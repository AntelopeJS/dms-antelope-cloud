import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { SubscribeMessage } from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { DEPLOYMENTS_TOPIC } from "../../deployments/follow";
import { callApi, ownerToken, ownerTokenFor } from "../helpers/api";
import {
  connectionPath,
  eventually,
  withMockCloud,
} from "../helpers/connection";
import {
  connectProject,
  deploymentsPath,
  productionHistory,
  PROJECT_ID,
  readItems,
  readRows,
  summaries,
} from "../helpers/deployments";
import { patchVariables, postVariables } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";
import { DEFAULT_PROJECTS } from "../mock-cloud-api";
import { DEFAULT_DEPLOYMENTS } from "../mock-cloud-story";

const ENVIRONMENTS = `GET /api/cloud/projects/${PROJECT_ID}/environments`;
const HISTORY = `GET /api/cloud/projects/${PROJECT_ID}/deployments`;
const DETAIL = "GET /api/cloud/deployments/dep-preview-5";
const TAB_FILTERS = [
  "?filter_stage=is:active",
  "?filter_stage=is:failed",
  "?filter_triggerKind=is:rollback",
];
const NEW_ROW = "production #5 Queued";
/** Time for requests sent together to reach the module, and to ask the mock for what they do not share. */
const ARRIVAL_MS = 500;
const POLL_MS = 20;
const VARIABLE = { serviceId: "svc-production-web", key: "ADDED", value: "1" };

const OTHER_TENANT = "antelope-cloud-shared-reads";
const OTHER_PROJECT = "prj-other";
const OTHER_HISTORY = `GET /api/cloud/projects/${OTHER_PROJECT}/deployments`;
const OTHER_INTERVAL_S = 0.01;

const connectedSchema = z.object({ connected: z.boolean() });
const idsSchema = z.object({ results: z.array(z.object({ id: z.string() })) });

function count(cloud: MockCloud, request: string): number {
  return cloud.requests.filter((one) => one === request).length;
}

async function reaches(
  cloud: MockCloud,
  request: string,
  times: number,
): Promise<number> {
  return eventually(
    async () => count(cloud, request),
    (seen) => seen >= times,
    POLL_MS,
  );
}

interface HeldAnswer {
  /** Waits until the mock decided the answer it holds. */
  decided(): Promise<void>;
  release(): void;
}

/** Holds the answer to the next `request` alone, once decided. */
function holdNext(cloud: MockCloud, request: string): HeldAnswer {
  let held = false;
  const release = cloud.holdAnswers((one) => {
    if (held || one !== request) return false;
    held = true;
    return true;
  });
  return {
    release,
    async decided() {
      await eventually(async () => held, Boolean, POLL_MS);
      assert.ok(held, `${request} is held`);
    },
  };
}

/** Counts what the module tells the open deployment pages while `run` runs. */
async function whileCounting(
  run: (announced: () => number) => Promise<void>,
): Promise<void> {
  let announcements = 0;
  const unsubscribe = SubscribeMessage(DEPLOYMENTS_TOPIC, () => {
    announcements += 1;
  });
  try {
    await run(() => announcements);
  } finally {
    unsubscribe();
  }
}

/** Waits until the module announced something past the first `before` times. */
async function announcedAfter(
  announced: () => number,
  before: number,
): Promise<void> {
  const total = await eventually(
    async () => announced(),
    (seen) => seen > before,
    POLL_MS,
  );
  assert.ok(total > before, "the module announced the change");
}

describe("Deployments list read by several requests at once", () => {
  const cloud = withMockCloud();

  it("reads the environments and the history once for the rows and the three tab counters, answers each its own rows, and reads again afterwards", async () => {
    await connectProject(cloud());
    const held = holdNext(cloud(), HISTORY);

    const reads = Promise.all(["", ...TAB_FILTERS].map(readRows));
    await held.decided();
    await sleep(ARRIVAL_MS);
    held.release();
    const [all, active, failed, rollbacks] = await reads;
    const together = [count(cloud(), ENVIRONMENTS), count(cloud(), HISTORY)];
    await readRows();

    assert.equal(all.length, 6);
    assert.deepEqual(summaries(active), ["preview #5 Building"]);
    assert.deepEqual(summaries(failed), [
      "production #4 Failed",
      "preview #3 Failed",
    ]);
    assert.deepEqual(rollbacks, []);
    assert.deepEqual(together, [1, 1]);
    assert.equal(count(cloud(), HISTORY), 2);
  });

  it("lists a deployment started during a read once the module announced a change, while that read still waits", async () => {
    await connectProject(cloud());
    await whileCounting(async (announced) => {
      await readRows();
      await announcedAfter(announced, 0);
      const held = holdNext(cloud(), HISTORY);
      const early = readRows();
      await held.decided();
      cloud().deployments.deployCommit({
        environmentId: "env-production",
        commit: "5".repeat(40),
      });
      const before = announced();
      cloud().deployments.advance("dep-preview-5", "checking");
      await announcedAfter(announced, before);

      const late = readRows();
      await reaches(cloud(), HISTORY, 3);
      held.release();

      assert.ok(summaries(await late).includes(NEW_ROW));
      assert.ok(!summaries(await early).includes(NEW_ROW));
    });
  });

  for (const { settles, refusedKey } of [
    { settles: "succeeds", refusedKey: null },
    { settles: "is refused", refusedKey: VARIABLE.key },
  ]) {
    it(`reads again after a write that ${settles} during a read, and lets later requests join that newer read once the older one ends`, async () => {
      await connectProject(cloud());
      cloud().deployments.set(productionHistory(3));
      await patchVariables(cloud(), { refusedKey });
      const olderHeld = holdNext(cloud(), HISTORY);
      const older = readRows();
      await olderHeld.decided();

      const written = await postVariables("/variables", VARIABLE);
      const newerHeld = holdNext(cloud(), HISTORY);
      const newer = readRows();
      await newerHeld.decided();
      olderHeld.release();
      await older;
      const joining = readRows();
      await sleep(ARRIVAL_MS);
      newerHeld.release();
      await Promise.all([newer, joining]);

      assert.equal(written.ok, refusedKey === null);
      assert.equal(count(cloud(), HISTORY), 2);
    });
  }
});

describe("Deployment page read by several requests at once", () => {
  const cloud = withMockCloud();

  it("shows the step a deployment reached during a read once the module announced it, while that read still waits", async () => {
    await connectProject(cloud());
    await whileCounting(async (announced) => {
      await readItems("dep-preview-5", "/steps");
      await announcedAfter(announced, 0);
      const held = holdNext(cloud(), DETAIL);
      const early = readItems("dep-preview-5", "/steps");
      await held.decided();
      const before = announced();
      cloud().deployments.advance("dep-preview-5", "checking");
      await announcedAfter(announced, before);

      const late = readItems("dep-preview-5", "/steps");
      await reaches(cloud(), DETAIL, 3);
      held.release();

      assert.ok((await late).includes("Health check: In progress"));
      assert.ok((await early).includes("Build image: In progress"));
    });
  });
});

describe("Deployments list read by two workspaces at once", () => {
  const cloud = withMockCloud();

  afterEach(async () => {
    const other = await ownerTokenFor(OTHER_TENANT);
    await callApi(connectionPath("/sign-out"), other, {});
  });

  async function connectOther(token: string): Promise<void> {
    cloud().setNextDeviceInterval(OTHER_INTERVAL_S);
    await callApi(connectionPath("/connect"), token, {});
    cloud().decideDevice("approve");
    await eventually(
      async () => {
        const state = await callApi(connectionPath("/state"), token);
        return connectedSchema.parse(await state.json());
      },
      ({ connected }) => connected,
      POLL_MS,
    );
    const chosen = await callApi(connectionPath("/project"), token, {
      projectId: OTHER_PROJECT,
    });
    assert.equal(chosen.status, 200);
  }

  async function idsFor(token: string): Promise<string[]> {
    const list = await callApi(deploymentsPath("/list"), token);
    const { results } = idsSchema.parse(await list.json());
    return results.map(({ id }) => id);
  }

  it("answers each the deployments of its own project", async () => {
    cloud().setProjects([
      ...DEFAULT_PROJECTS,
      {
        ...DEFAULT_PROJECTS[0],
        id: OTHER_PROJECT,
        slug: "other",
        environments: [{ id: "env-other", name: "production", services: [] }],
      },
    ]);
    cloud().deployments.set([
      ...DEFAULT_DEPLOYMENTS,
      {
        ...DEFAULT_DEPLOYMENTS[0],
        id: "dep-other-1",
        environmentId: "env-other",
        status: "succeeded",
        revisions: [],
      },
    ]);
    await connectProject(cloud());
    const owner = await ownerToken();
    const other = await ownerTokenFor(OTHER_TENANT);
    await connectOther(other);
    const release = cloud().holdAnswers((one) => one.endsWith("/deployments"));

    const reads = Promise.all([idsFor(owner), idsFor(other)]);
    await reaches(cloud(), HISTORY, 1);
    await reaches(cloud(), OTHER_HISTORY, 1);
    release();
    const [own, others] = await reads;

    assert.equal(own.length, 6);
    assert.ok(!own.includes("dep-other-1"));
    assert.deepEqual(others, ["dep-other-1"]);
  });
});
