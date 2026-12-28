import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { mock } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import {
  type RealtimeMessage,
  SubscribeMessage,
  type UnsubscribeMessage,
} from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { PROJECT_TOPICS } from "../../connection/announce";
import { moveEnvironmentBranch } from "../../git/promotion";
import { commitId, environmentName } from "../../git/refs";
import {
  eventually,
  postRoute,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { postTo, readRoute } from "../helpers/pages";
import { withProjectModules } from "../helpers/project";
import {
  beforeOriginAnswers,
  git,
  newRepository,
  originBranch,
  type PipelineCommits,
  pushPipeline,
  type TestRepository,
} from "../helpers/repository";
import type { MockCloud, MockEnvironmentInput } from "../mock-cloud";
import { TEST_FOLLOW_INTERVAL_MS } from "../stack";

const PROJECT = "prj-acme-shop";
const PRODUCTION_PATH = `/api/cloud/projects/${PROJECT}/environments/env-production`;
const PROMOTION_REQUEST = `POST ${PRODUCTION_PATH}/promotion`;
const PRODUCTION_READ = `GET ${PRODUCTION_PATH}`;
const PRODUCTION_BRANCH = "env/production";
const SETTLE_MS = TEST_FOLLOW_INTERVAL_MS * 6;

const rowsSchema = z.object({
  results: z.array(
    z.object({
      label: z.string(),
      serving: z.string().nullable(),
      state: z.string(),
      stateDetail: z.object({ text: z.string() }).nullable(),
    }),
  ),
});

async function readRows(): Promise<z.infer<typeof rowsSchema>["results"]> {
  return (await readRoute("environments", "/rows", rowsSchema)).results;
}

function pipeline(
  commits: PipelineCommits,
  productionBranch: string | null,
): MockEnvironmentInput[] {
  return [
    {
      id: "env-preview",
      name: "preview",
      branch: "env/preview",
      serving: { number: 6, commit: commits.preview },
    },
    {
      id: "env-staging",
      name: "staging",
      branch: "env/staging",
      serving: { number: 5, commit: commits.staging },
    },
    {
      id: "env-production",
      name: "production",
      branch: productionBranch,
      isProtected: true,
      serving: { number: 2, commit: commits.production },
      services: ["web", "worker"],
    },
  ];
}

function short(commit: string): string {
  return commit.slice(0, 7);
}

describe("Environments page promotion, followed until it serves or fails", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;
  let commits: PipelineCommits;
  let announcements: RealtimeMessage[];
  let unsubscribes: UnsubscribeMessage[] = [];

  function listenToProjectPages(): void {
    announcements = [];
    unsubscribes = PROJECT_TOPICS.map((topic) =>
      SubscribeMessage(topic, (message) => {
        if (message.tenantId === DEFAULT_TENANT_ID) {
          announcements.push(message);
        }
      }),
    );
  }

  function productionReads(): number {
    return cloud().requests.filter((request) => request === PRODUCTION_READ)
      .length;
  }

  async function promoteStaging(): Promise<void> {
    const promote = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );
    if (promote.status !== 202) {
      throw new Error(`Promote answered ${promote.status}`);
    }
  }

  async function deliverPush(): Promise<void> {
    const pushed = await originBranch(repository.path, PRODUCTION_BRANCH);
    if (pushed === null) throw new Error("origin has no env/production");
    cloud().push(PRODUCTION_BRANCH, pushed);
  }

  async function announcedOnce(): Promise<void> {
    await eventually(
      () => Promise.resolve(announcements.length),
      (count) => count > 0,
    );
  }

  async function readsAfterSettling(): Promise<[number, number]> {
    const settled = productionReads();
    await sleep(SETTLE_MS);
    return [settled, productionReads()];
  }

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, pipeline(commits, PRODUCTION_BRANCH));
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  });

  it("tells open pages nothing while AntelopeJS Cloud has not deployed the push, then once Production serves it, and stops reading Production", async () => {
    await promoteStaging();
    listenToProjectPages();
    await eventually(
      () => Promise.resolve(productionReads()),
      (reads) => reads >= 2,
    );
    const beforePush = announcements.length;

    await deliverPush();
    await announcedOnce();
    const [settled, later] = await readsAfterSettling();

    assert.deepEqual(
      [beforePush, announcements.length, later],
      [0, 1, settled],
    );
    assert.equal(
      (await readRows())[2].serving,
      `#3 · ${short(commits.staging)}`,
    );
  });

  it("tells open pages once the pushed build fails, and stops reading Production", async () => {
    cloud().failNextBuild();
    await promoteStaging();
    listenToProjectPages();

    await deliverPush();
    await announcedOnce();
    const [settled, later] = await readsAfterSettling();

    assert.deepEqual([announcements.length, later], [1, settled]);
  });

  it("follows a Production that tracks no branch too, and stops at the first read after the promotion that finds it serving the commit", async () => {
    cloud().setEnvironments(PROJECT, pipeline(commits, null));
    await promoteStaging();
    listenToProjectPages();

    await announcedOnce();
    const [settled, later] = await readsAfterSettling();

    assert.deepEqual([announcements.length, settled, later], [1, 2, 2]);
  });

  it("follows Production once when Staging is promoted twice", async () => {
    await promoteStaging();
    await promoteStaging();
    listenToProjectPages();

    await deliverPush();
    await announcedOnce();
    await sleep(SETTLE_MS);

    assert.equal(announcements.length, 1);
  });
});

describe("Environments page promotion", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;
  let commits: PipelineCommits;

  async function deliverPush(mock: MockCloud): Promise<void> {
    const pushed = await originBranch(repository.path, PRODUCTION_BRANCH);
    if (pushed === null) throw new Error("origin has no env/production");
    mock.push(PRODUCTION_BRANCH, pushed);
  }

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, pipeline(commits, PRODUCTION_BRANCH));
  });

  it("moves origin's env/production to the commit Staging serves, and asks AntelopeJS Cloud for no second build", async () => {
    const promote = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.deepEqual(
      [
        promote.status,
        await originBranch(repository.path, PRODUCTION_BRANCH),
        cloud().requests.includes(PROMOTION_REQUEST),
      ],
      [202, commits.staging, false],
    );
  });

  it("promotes while env/production is the branch checked out, and leaves the local branch where it was", async () => {
    await git(
      repository.path,
      "checkout",
      "--quiet",
      "-B",
      PRODUCTION_BRANCH,
      commits.production,
    );

    const promote = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.deepEqual(
      [
        promote.status,
        await originBranch(repository.path, PRODUCTION_BRANCH),
        await git(repository.path, "rev-parse", PRODUCTION_BRANCH),
      ],
      [202, commits.staging, commits.production],
    );
  });

  it("lists the version Production serves once AntelopeJS Cloud deploys the push", async () => {
    await postTo("environments", "/promote?environment=env-staging");
    await deliverPush(cloud());

    assert.deepEqual(
      (await readRows()).map(({ label, serving }) => [label, serving]),
      [
        ["Preview", `#6 · ${short(commits.preview)}`],
        ["Staging", `#5 · ${short(commits.staging)}`],
        ["Production", `#3 · ${short(commits.staging)}`],
      ],
    );
  });

  it("keeps Production serving its version when the pushed build fails, and says so", async () => {
    cloud().failNextBuild();

    await postTo("environments", "/promote?environment=env-staging");
    await deliverPush(cloud());
    const production = (await readRows())[2];

    assert.deepEqual(
      [production.serving, production.state, production.stateDetail?.text],
      [
        `#2 · ${short(commits.production)}`,
        "Live",
        "#3 failed · #2 keeps the traffic",
      ],
    );
  });

  it("asks AntelopeJS Cloud to deploy the commit on a Production that tracks no branch, and leaves origin as it is", async () => {
    cloud().setEnvironments(PROJECT, pipeline(commits, null));

    const promote = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );
    const production = cloud()
      .environmentsOf(PROJECT)
      .find(({ name }) => name === "production");

    assert.deepEqual(
      [
        promote.status,
        cloud().requests.includes(PROMOTION_REQUEST),
        production?.serving?.commit,
        await originBranch(repository.path, PRODUCTION_BRANCH),
      ],
      [202, true, commits.staging, commits.production],
    );
  });
});

describe("Environments page creation and deletion", () => {
  const cloud = withMockCloud();
  withProjectModules();

  beforeEach(async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(
      PROJECT,
      pipeline(
        {
          production: "2".repeat(40),
          staging: "5".repeat(40),
          preview: "6".repeat(40),
        },
        PRODUCTION_BRANCH,
      ),
    );
  });

  it("creates an environment building env/<name>, with the services of the one it copies", async () => {
    const create = await postTo("environments", "/create", {
      name: "QA",
      branch: "",
      cloneFrom: "env-production",
    });
    const created = cloud()
      .environmentsOf(PROJECT)
      .find(({ name }) => name === "qa");

    assert.equal(create.status, 200);
    assert.deepEqual(
      [created?.branch, created?.services.map(({ name }) => name)],
      ["env/qa", ["web", "worker"]],
    );
    assert.deepEqual(
      (await readRows()).map(({ label }) => label),
      ["Preview", "Staging", "Production", "Qa"],
    );
  });

  it("has open pages read the list again after a copy AntelopeJS Cloud did not confirm, which may be in it", async () => {
    const announced: RealtimeMessage[] = [];
    const unsubscribe = SubscribeMessage(PROJECT_TOPICS[1], (message) =>
      announced.push(message),
    );
    cloud().failRequests({
      when: (request) =>
        request === `POST /api/cloud/projects/${PROJECT}/environments`,
      status: 504,
      code: null,
    });

    const refused = await postTo("environments", "/create", {
      name: "QA",
      cloneFrom: "env-production",
    });
    await eventually(
      () => Promise.resolve(announced.length),
      (count) => count > 0,
    );
    unsubscribe();

    assert.deepEqual([refused.status, announced.length], [409, 1]);
  });

  it("deletes an environment that is not protected", async () => {
    const remove = await postTo(
      "environments",
      "/delete?environment=env-preview",
    );

    assert.equal(remove.status, 200);
    assert.deepEqual(
      (await readRows()).map(({ label }) => label),
      ["Staging", "Production"],
    );
  });
});

/** How much faster the time limits of the promotion under test run out: a minute in 1 s. */
const SPEED = 60;

describe("Push of a promotion that takes more than a minute", function () {
  this.timeout(20_000);

  const accelerated = new AsyncLocalStorage<boolean>();

  beforeEach(() => {
    const { setTimeout: wait } = globalThis;
    mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) =>
      wait(run, accelerated.getStore() ? (ms ?? 0) / SPEED : ms),
    );
  });

  afterEach(() => mock.restoreAll());

  it("moves the next stage's branch on origin", async () => {
    const repository = await newRepository();
    const { path } = repository;
    const commit = commitId((await pushPipeline(path)).staging);
    assert.ok(commit);
    await beforeOriginAnswers(repository, "receive-pack", "sleep 1.5");

    const move = await accelerated.run(true, () =>
      moveEnvironmentBranch(path, environmentName("production"), commit),
    );

    assert.deepEqual(move, { kind: "pushed" });
    assert.equal(await originBranch(path, PRODUCTION_BRANCH), commit);
  });
});
