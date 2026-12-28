import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { eventually, withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentPath,
  post,
  productionHistory,
  PROJECT_ID,
  read,
  readRows,
  refusalOf,
  summaries,
} from "../helpers/deployments";
import type { MockCloud } from "../mock-cloud";
import { DEFAULT_DEPLOYMENTS } from "../mock-cloud-story";

const ENVIRONMENTS = `GET /api/cloud/projects/${PROJECT_ID}/environments`;
const HISTORY = `GET /api/cloud/projects/${PROJECT_ID}/deployments`;
/** Long enough for one answer to reach the module before another held one. */
const LEAD_MS = 300;
const POLL_MS = 20;

function isEnvironments(request: string): boolean {
  return request === ENVIRONMENTS;
}

function isHistory(request: string): boolean {
  return request === HISTORY;
}

function historyReads(cloud: MockCloud): number {
  return cloud.requests.filter(isHistory).length;
}

/** Whether the module asks for the history before `release` lets the environments answer. */
async function asksEarly(
  cloud: MockCloud,
  open: () => Promise<object>,
): Promise<boolean> {
  const before = historyReads(cloud);
  const release = cloud.holdAnswers(isEnvironments);
  const opening = open();
  await sleep(LEAD_MS);
  const early = historyReads(cloud) > before;
  release();
  await opening;
  return early;
}

describe("Deployment history asked for beside the environments", () => {
  const cloud = withMockCloud();
  let unhandledRejections = 0;
  const countUnhandled = () => {
    unhandledRejections += 1;
  };

  beforeEach(() => {
    unhandledRejections = 0;
    process.on("unhandledRejection", countUnhandled);
  });

  afterEach(() => {
    process.off("unhandledRejection", countUnhandled);
  });

  it("asks for the history while the environments are still unanswered, for the list, one deployment and a rollback", async () => {
    await connectProject(cloud());

    const list = await asksEarly(cloud(), () => readRows());
    const one = await asksEarly(cloud(), () =>
      read(deploymentPath("dep-production-3", "/facts")),
    );
    const rollback = await asksEarly(cloud(), () =>
      post(deploymentPath("dep-production-2", "/rollback")),
    );

    assert.deepEqual([list, one, rollback], [true, true, true]);
  });

  it("answers a revoked sign-in, not the history's failure that came first", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();
    cloud().failRequests({ when: isHistory, status: 503, code: null });
    const release = cloud().holdAnswers(isEnvironments);

    const rollingBack = post(deploymentPath("dep-production-2", "/rollback"));
    await sleep(LEAD_MS);
    release();

    assert.deepEqual(await refusalOf(await rollingBack), {
      status: 409,
      error: "sign_in_revoked",
    });
  });

  for (const { first, isHeld } of [
    { first: "history", isHeld: isEnvironments },
    { first: "environments", isHeld: isHistory },
  ]) {
    it(`leaves no rejection unhandled when both reads fail, the ${first} first`, async () => {
      await connectProject(cloud());
      cloud().failRequests({
        when: (request) => isEnvironments(request) || isHistory(request),
        status: 503,
        code: null,
      });
      const release = cloud().holdAnswers(isHeld);

      const reading = readRows();
      await sleep(LEAD_MS);
      release();
      const rows = await reading;
      await sleep(LEAD_MS);

      assert.deepEqual(rows, []);
      assert.equal(unhandledRejections, 0);
    });
  }

  it("asks for no later page once the environments are refused", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(250));
    cloud().failRequests({ when: isEnvironments, status: 429, code: null });

    const rows = await readRows();
    await sleep(LEAD_MS);

    assert.deepEqual(rows, []);
    assert.ok(historyReads(cloud()) <= 1);
  });

  for (const { count, reads } of [
    { count: 0, reads: 2 },
    { count: 3, reads: 2 },
    { count: 250, reads: 4 },
  ]) {
    it(`lists a deployment queued after the history of ${count} was read and before the environments were, for one more request`, async () => {
      await connectProject(cloud());
      cloud().deployments.set(productionHistory(count));
      const release = cloud().holdRequests(isEnvironments);

      const reading = readRows();
      await eventually(
        async () => historyReads(cloud()),
        (seen) => seen > 0,
        POLL_MS,
      );
      await sleep(LEAD_MS);
      cloud().deployments.deployCommit({
        environmentId: "env-production",
        commit: "9".repeat(40),
      });
      release();
      const rows = await reading;

      assert.equal(rows.length, count + 1);
      assert.equal(summaries(rows)[0], `production #${count + 1} Queued`);
      assert.equal(historyReads(cloud()), reads);
    });
  }

  it("reads each page once while nothing is queued in between: a running target, a rollback, and a target older than the first page", async () => {
    await connectProject(cloud());
    const cost = async () => {
      const before = historyReads(cloud());
      await readRows();
      return historyReads(cloud()) - before;
    };

    const running = await cost();
    await post(deploymentPath("dep-production-2", "/rollback"));
    const rolledBack = await cost();
    cloud().deployments.set([
      ...productionHistory(150),
      ...DEFAULT_DEPLOYMENTS.filter(({ id }) => id === "dep-preview-4").map(
        (deployment) => ({
          ...deployment,
          createdAt: "2025-01-01T00:00:00.000Z",
        }),
      ),
    ]);
    const oldTarget = await cost();

    assert.deepEqual([running, rolledBack, oldTarget], [1, 1, 2]);
  });
});
