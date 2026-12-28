import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { eventually, signIn, withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentsPath,
  read,
  readAs,
  productionHistory,
  readRows,
  summaries,
} from "../helpers/deployments";
import type { MockDeployment } from "../mock-cloud-deployments";
import { DEFAULT_DEPLOYMENTS } from "../mock-cloud-story";

const ROUTE_LIST = [
  "preview #5 Building",
  "production #4 Failed",
  "preview #4 Live",
  "preview #3 Failed",
  "production #3 Live",
  "production #2 Superseded",
];

const PROJECT_ROUTE = "GET /api/cloud/projects/prj-acme-shop/deployments";

const ENVIRONMENTS_ROUTE = "GET /api/cloud/projects/prj-acme-shop/environments";

/** Long enough for one answer to reach the module before another held one. */
const LEAD_MS = 300;

const publishStepsSchema = z.object({
  state: z.string(),
  deploymentId: z.string().optional(),
  steps: z.array(z.object({ id: z.string(), status: z.string() })),
});

function readPublishSteps(environment: string, commit: string) {
  return readAs(
    deploymentsPath(
      "/publish-steps",
      `?environment=${environment}&commit=${commit.repeat(40)}`,
    ),
    publishStepsSchema,
  );
}

function stepStates(answer: z.infer<typeof publishStepsSchema>): string[] {
  return answer.steps.map(({ id, status }) => `${id} ${status}`);
}

function replacedStory(): MockDeployment[] {
  return [
    ...DEFAULT_DEPLOYMENTS,
    {
      id: "dep-production-5",
      number: 5,
      environmentId: "env-production",
      status: "cancelled",
      trigger: "push",
      commit: "5".repeat(40),
      branch: "env/production",
      createdAt: "2026-11-10T10:00:00.000Z",
      finishedAt: "2026-11-10T10:00:20.000Z",
      revisions: [],
    },
    {
      id: "dep-production-6",
      number: 6,
      environmentId: "env-production",
      status: "building",
      trigger: "push",
      commit: "6".repeat(40),
      branch: "env/production",
      createdAt: "2026-11-10T10:00:30.000Z",
      finishedAt: null,
      revisions: [],
    },
  ];
}

function newerPreviewHistory(count: number): MockDeployment[] {
  return productionHistory(count).map((deployment) => ({
    ...deployment,
    id: `dep-preview-many-${deployment.number}`,
    environmentId: "env-preview",
    branch: "env/preview",
    createdAt: new Date(
      Date.UTC(2026, 10, 11, 0, deployment.number),
    ).toISOString(),
    revisions: [],
  }));
}

function progressStreams(streams: readonly string[]): number {
  return streams.filter((name) => name === "progress dep-preview-5").length;
}

describe("Deployments list", () => {
  const cloud = withMockCloud();

  it("lists every deployment of the project from the Cloud project route, newest first, a succeeded one no longer served as Superseded", async () => {
    await connectProject(cloud());

    const rows = await readRows();

    assert.deepEqual(summaries(rows), ROUTE_LIST);
    const served = rows.find(({ id }) => id === "dep-production-3");
    assert.deepEqual(
      [served?.trigger, served?.durationSeconds, served?.source],
      ["Promotion", 210, "env/production @ 3333333"],
    );
    assert.ok(cloud().requests.includes(PROJECT_ROUTE));
  });

  it("composes the list from the environments and their histories while the project route answers 404, a history-only deployment included", async () => {
    await connectProject(cloud());
    cloud().deployments.setProjectRoute(false);

    const rows = await readRows();

    assert.deepEqual(summaries(rows), [
      "preview #5 Building",
      "production #4 Failed",
      "preview #4 Live",
      "production #3 Live",
      "production — Superseded",
    ]);
    assert.deepEqual(
      [rows[4].source, rows[4].startedAt, rows[4].trigger],
      ["env/production @ 2222222", "2026-11-07T09:00:00.000Z", null],
    );
  });

  it("reads an ended history-only deployment's status from the Cloud no more once it read it", async () => {
    await connectProject(cloud());
    cloud().deployments.setProjectRoute(false);
    const reads = () =>
      cloud().requests.filter(
        (request) => request === "GET /api/cloud/deployments/dep-production-2",
      ).length;

    await readRows();
    const afterFirst = reads();
    await readRows();

    assert.equal(reads(), afterFirst);
  });

  it("filters the rows on the stage, environment and trigger the table sends", async () => {
    await connectProject(cloud());

    const failed = await readRows("?filter_stage=is:failed");
    const active = await readRows("?filter_stage=is:active");
    const production = await readRows(
      "?filter_environmentId=is:env-production",
    );
    const rollbacks = await readRows("?filter_triggerKind=is:rollback");

    assert.deepEqual(summaries(failed), [
      "production #4 Failed",
      "preview #3 Failed",
    ]);
    assert.deepEqual(summaries(active), ["preview #5 Building"]);
    assert.deepEqual(
      summaries(production),
      ROUTE_LIST.filter((row) => row.startsWith("production")),
    );
    assert.deepEqual(rollbacks, []);
  });

  it("follows a running deployment once however often the list is read, and lets it go once it is live", async () => {
    await connectProject(cloud());

    await readRows();
    await readRows();
    const following = await eventually(
      async () => progressStreams(cloud().deployments.openStreams),
      (count) => count > 0,
    );
    await readRows();
    cloud().deployments.advance("dep-preview-5", "succeeded");
    const after = await eventually(
      async () => progressStreams(cloud().deployments.openStreams),
      (count) => count === 0,
    );

    assert.equal(following, 1);
    assert.equal(after, 0);
    assert.deepEqual(summaries(await readRows()).slice(0, 3), [
      "preview #5 Live",
      "production #4 Failed",
      "preview #4 Superseded",
    ]);
  });
});

describe("Deployments list filters", () => {
  const cloud = withMockCloud();

  for (const { filter, query, listed } of [
    {
      filter: "is not",
      query: "?filter_stage=is_not:failed",
      listed: ROUTE_LIST.filter((row) => !row.endsWith("Failed")),
    },
    {
      filter: "contains, upper and lower case alike",
      query: "?filter_environmentId=contains:PROD",
      listed: ROUTE_LIST.filter((row) => row.startsWith("production")),
    },
    {
      filter: "does not contain",
      query: "?filter_environmentId=not_contains:PROD",
      listed: ROUTE_LIST.filter((row) => row.startsWith("preview")),
    },
    { filter: "is empty", query: "?filter_stage=is_empty:", listed: [] },
    {
      filter: "is not empty",
      query: "?filter_stage=is_not_empty:",
      listed: ROUTE_LIST,
    },
    {
      filter: "none, for a filter with no value",
      query: "?filter_stage=",
      listed: ROUTE_LIST,
    },
    {
      filter: "is, beside the filter of the open tab on the same column",
      query: "?filter_stage=is:failed&filter_stage=is_not:failed",
      listed: [],
    },
  ]) {
    it(`lists the rows a filter keeps with the mode "${filter}"`, async () => {
      await connectProject(cloud());

      assert.deepEqual(summaries(await readRows(query)), listed);
    });
  }
});

describe("Deployments list read while a deployment goes live", () => {
  const cloud = withMockCloud();

  it("keeps the deployment under way until the environment reads as serving it, never Superseded", async () => {
    await connectProject(cloud());
    cloud().deployments.advance("dep-preview-5", "switching");
    const release = cloud().holdRequests((one) => one === PROJECT_ROUTE);

    const reading = readRows();
    await sleep(LEAD_MS);
    cloud().deployments.advance("dep-preview-5", "succeeded");
    release();
    const during = summaries(await reading)[0];
    const after = summaries(await readRows())[0];

    assert.deepEqual(
      [during, after],
      ["preview #5 Switching traffic", "preview #5 Live"],
    );
  });
});

describe("Deployments list paging", () => {
  const cloud = withMockCloud();

  it("follows the Cloud's next page of the project route, so a deployment older than the newest 100 is listed", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));

    const rows = await readRows();

    assert.equal(rows.length, 105);
    assert.equal(rows[rows.length - 1]?.name, "#1");
  });

  it("stops following pages at 1,000 deployments, the newest ones", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(1_005));

    const rows = await readRows();

    assert.equal(rows.length, 1_000);
    assert.equal(rows[rows.length - 1]?.name, "#6");
  });

  it("keeps the pages it read when the Cloud refuses a later one, instead of failing the list or falling back", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));
    cloud().deployments.setLaterPages("refused");

    const rows = await readRows();

    assert.equal(rows.length, 100);
    assert.equal(rows[0]?.name, "#105");
  });

  it("stops following pages that repeat their cursor or add no new deployment, without listing one twice", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));

    cloud().deployments.setLaterPages("repeated");
    const repeated = await readRows();
    cloud().deployments.setLaterPages("empty");
    const empty = await readRows();
    cloud().deployments.setLaterPages("ignored");
    const ignored = await readRows();

    assert.equal(repeated.length, 105);
    assert.equal(new Set(repeated.map(({ name }) => name)).size, 105);
    assert.equal(empty.length, 100);
    assert.equal(ignored.length, 100);
  });
});

describe("Deployments page gate and publish steps", () => {
  const cloud = withMockCloud();

  it("closes the page and reads nothing from the Cloud for a workspace without a project", async () => {
    await signIn(cloud());

    const gate = await read(deploymentsPath("/gate"));
    const list = await read(deploymentsPath("/list"));

    assert.deepEqual(gate.body, {
      ready: false,
      emptyState: {
        title: "No project chosen",
        description:
          "Choose the AntelopeJS Cloud project this DMS publishes on the Connection page.",
        icon: "i-ph-folder-simple",
        actions: [
          {
            label: "Open Connection",
            to: "/modules/antelope-cloud/connection",
          },
        ],
      },
    });
    assert.deepEqual(list.body, { results: [], total: 0 });
    assert.deepEqual(
      cloud().requests.filter((request) => request.includes("deployments")),
      [],
    );
  });

  it("answers a publish's Cloud steps: waiting until the Cloud picks its commit up, then each step as the deployment moves", async () => {
    await connectProject(cloud());

    const unknown = await readPublishSteps("preview", "f");
    const building = await readPublishSteps("preview", "c");
    cloud().deployments.advance("dep-preview-5", "checking");
    const checking = await readPublishSteps("preview", "c");
    const failedCheck = await readPublishSteps("production", "4");

    assert.deepEqual(
      [unknown.state, unknown.deploymentId, stepStates(unknown)],
      [
        "waiting",
        undefined,
        ["provision todo", "build todo", "health todo", "switch todo"],
      ],
    );
    assert.deepEqual(
      [building.state, building.deploymentId, stepStates(building)],
      [
        "following",
        "dep-preview-5",
        ["provision skipped", "build running", "health todo", "switch todo"],
      ],
    );
    assert.deepEqual(stepStates(checking), [
      "provision skipped",
      "build done",
      "health running",
      "switch todo",
    ]);
    assert.deepEqual(stepStates(failedCheck), [
      "provision skipped",
      "build done",
      "health failed",
      "switch skipped",
    ]);
  });

  it("follows a commit's deployment that a newer push replaced, a cancelled one as cancelled, and a superseded one as done", async () => {
    await connectProject(cloud());
    cloud().deployments.set(replacedStory());

    const cancelled = await readPublishSteps("production", "5");
    const superseded = await readPublishSteps("production", "2");
    const missing = await readPublishSteps("production", "7");

    assert.deepEqual(
      [cancelled.state, cancelled.deploymentId, stepStates(cancelled)],
      [
        "following",
        "dep-production-5",
        ["provision skipped", "build done", "health skipped", "switch skipped"],
      ],
    );
    assert.deepEqual(
      [superseded.state, superseded.deploymentId, stepStates(superseded)],
      [
        "following",
        "dep-production-2",
        ["provision skipped", "build done", "health done", "switch done"],
      ],
    );
    assert.deepEqual(
      [missing.state, missing.deploymentId],
      ["waiting", undefined],
    );
  });
});

describe("Publish steps of a commit the environment neither targets nor serves", () => {
  const cloud = withMockCloud();

  it("finds a commit's replaced deployment behind another environment's 150 newer ones, in one read of the environments and one of the deployments", async () => {
    await connectProject(cloud());
    cloud().deployments.set([...replacedStory(), ...newerPreviewHistory(150)]);
    const before = cloud().requests.length;

    const cancelled = await readPublishSteps("production", "5");

    assert.deepEqual(
      [cancelled.state, cancelled.deploymentId],
      ["following", "dep-production-5"],
    );
    const asked = cloud().requests.slice(before);
    assert.deepEqual(
      asked.filter((request) =>
        [ENVIRONMENTS_ROUTE, PROJECT_ROUTE].includes(request),
      ),
      [ENVIRONMENTS_ROUTE, PROJECT_ROUTE],
    );
  });

  it("waits for an unknown commit while the project route answers 404, reading the histories of the followed environment's services only", async () => {
    await connectProject(cloud());
    cloud().deployments.setProjectRoute(false);
    const before = cloud().requests.length;

    const unknown = await readPublishSteps("preview", "f");

    assert.equal(unknown.state, "waiting");
    const asked = cloud().requests.slice(before);
    assert.deepEqual(
      asked.filter((request) => request === ENVIRONMENTS_ROUTE),
      [ENVIRONMENTS_ROUTE],
    );
    assert.deepEqual(
      asked.filter((request) => request.includes("/services/")),
      ["GET /api/cloud/services/svc-preview-web/deployments"],
    );
  });
});
