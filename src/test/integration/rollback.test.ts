import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentPath,
  post,
  PROJECT_ID,
  productionHistory,
  readBanner,
  readRows,
  refusalOf,
  summaries,
} from "../helpers/deployments";
import { englishText } from "../helpers/locale";
import type { MockCloud } from "../mock-cloud";
import type { MockDeployment } from "../mock-cloud-deployments";
import { DEFAULT_DEPLOYMENTS } from "../mock-cloud-story";

const WEB = "svc-production-web";
const WORKER = "svc-production-worker";

function rollBack(id: string): Promise<Response> {
  return post(deploymentPath(id, "/rollback"));
}

function movedServices(cloud: MockCloud): string[] {
  return cloud.deployments.rollbacks.map(({ serviceId }) => serviceId);
}

function webOnlyStory(): MockDeployment[] {
  return DEFAULT_DEPLOYMENTS.map((deployment) =>
    deployment.id === "dep-production-2"
      ? {
          ...deployment,
          revisions: deployment.revisions.filter(
            ({ serviceId }) => serviceId === WEB,
          ),
        }
      : deployment,
  );
}

function buildingStory(): MockDeployment[] {
  return [
    ...DEFAULT_DEPLOYMENTS,
    {
      id: "dep-production-5",
      number: 5,
      environmentId: "env-production",
      status: "building",
      trigger: "promotion",
      commit: "5".repeat(40),
      branch: "env/production",
      createdAt: "2026-11-10T10:00:00.000Z",
      finishedAt: null,
      revisions: [],
    },
  ];
}

function replacedRollbackStory(): MockDeployment[] {
  const [web, worker] = ["web", "worker"].map((name) => ({
    serviceId: `svc-production-${name}`,
    revisionId: `rev-production-${name}-6`,
    number: 6,
  }));
  return [
    ...DEFAULT_DEPLOYMENTS,
    {
      id: "dep-production-r",
      number: 5,
      environmentId: "env-production",
      status: "succeeded",
      trigger: "rollback",
      commit: null,
      branch: null,
      createdAt: "2026-11-09T12:00:00.000Z",
      finishedAt: "2026-11-09T12:00:10.000Z",
      revisions: DEFAULT_DEPLOYMENTS.filter(
        ({ id }) => id === "dep-production-2",
      ).flatMap(({ revisions }) => revisions),
    },
    {
      id: "dep-production-6",
      number: 6,
      environmentId: "env-production",
      status: "succeeded",
      trigger: "push",
      commit: "6".repeat(40),
      branch: "env/production",
      createdAt: "2026-11-10T10:00:00.000Z",
      finishedAt: "2026-11-10T10:03:00.000Z",
      revisions: [web, worker],
    },
  ];
}

function shopWithDatabaseStory(): MockDeployment[] {
  return [2, 3].map((number) => ({
    id: `dep-shop-${number}`,
    number,
    environmentId: "shop",
    status: "succeeded",
    trigger: "push",
    commit: String(number).repeat(40),
    branch: "env/production",
    createdAt: `2026-11-0${number}T10:00:00.000Z`,
    finishedAt: `2026-11-0${number}T10:03:00.000Z`,
    revisions: [
      {
        serviceId: "svc-shop-web",
        revisionId: `rev-shop-web-${number}`,
        number,
      },
    ],
  }));
}

interface Refusal {
  case: string;
  story?: () => MockDeployment[];
  deploymentId: string;
  text: string;
}

const REFUSALS: Refusal[] = [
  {
    case: "a deployment a service has no revision of",
    story: webOnlyStory,
    deploymentId: "dep-production-2",
    text: "A service of this environment has no revision of this deployment to go back to.",
  },
  {
    case: "a deployment while a newer one still rolls out",
    story: buildingStory,
    deploymentId: "dep-production-2",
    text: "A newer deployment is still rolling out on this environment. Wait until it ends.",
  },
  {
    case: "the deployment the environment serves",
    deploymentId: "dep-production-3",
    text: "This environment already runs this deployment.",
  },
  {
    case: "a deployment the project did not run",
    deploymentId: "dep-other-project",
    text: "This project ran no such deployment.",
  },
];

const messageSchema = z.object({ message: z.string() });

describe("Rollback", () => {
  const cloud = withMockCloud();

  it("puts every service of the environment back on the deployment's revisions, and the list shows the rollback live", async () => {
    await connectProject(cloud());

    const banner = await readBanner("dep-production-2", "/rollback-banner");
    const answer = await rollBack("dep-production-2");

    assert.deepEqual(
      banner?.actions?.map(({ label, target }) => [label, target.url]),
      [["Roll back", deploymentPath("dep-production-2", "/rollback")]],
    );
    assert.equal(
      banner?.actions?.[0]?.confirm?.description,
      "web, worker go back to the revisions of #2. The traffic of production switches at once.",
    );
    assert.equal(answer.status, 200);
    assert.deepEqual(cloud().deployments.rollbacks, [
      { serviceId: WEB, revisionId: "rev-production-web-2" },
      { serviceId: WORKER, revisionId: "rev-production-worker-2" },
    ]);
    const production = await readRows(
      "?filter_environmentId=is:env-production",
    );
    assert.deepEqual(summaries(production), [
      "production #5 Live",
      "production #4 Failed",
      "production #3 Superseded",
      "production #2 Superseded",
    ]);
    assert.deepEqual(
      summaries(await readRows("?filter_triggerKind=is:rollback")),
      ["production #5 Live"],
    );
  });

  it("rolls back to a deployment older than the newest 100 of the project", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));

    const answer = await refusalOf(await rollBack("dep-many-3"));

    assert.deepEqual(answer, { status: 200, error: null });
    assert.deepEqual(cloud().deployments.rollbacks, [
      { serviceId: WEB, revisionId: "rev-web-3" },
      { serviceId: WORKER, revisionId: "rev-worker-3" },
    ]);
  });

  it("answers cloud_unreachable, not rollback_not_found, when the Cloud fails to page to the deployment, and moves nothing", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));
    cloud().deployments.setLaterPages("refused");

    const answer = await refusalOf(await rollBack("dep-many-3"));

    assert.deepEqual(answer, { status: 502, error: "cloud_unreachable" });
    assert.deepEqual(cloud().deployments.rollbacks, []);
  });

  it("rolls back to a superseded rollback deployment through the revisions it lists, which another deployment's history holds", async () => {
    await connectProject(cloud());
    cloud().deployments.set(replacedRollbackStory());

    const banner = await readBanner("dep-production-r", "/rollback-banner");
    const answer = await refusalOf(await rollBack("dep-production-r"));

    assert.deepEqual(
      banner?.actions?.map(({ label }) => label),
      ["Roll back"],
    );
    assert.deepEqual(answer, { status: 200, error: null });
    assert.deepEqual(cloud().deployments.rollbacks, [
      { serviceId: WEB, revisionId: "rev-production-web-2" },
      { serviceId: WORKER, revisionId: "rev-production-worker-2" },
    ]);
  });

  it("rolls back the services deployments ship in an environment that also runs one they never ship, as a managed database is", async () => {
    await connectProject(cloud());
    cloud().setEnvironments(PROJECT_ID, [
      {
        id: "shop",
        name: "production",
        branch: "env/production",
        services: ["web", "database"],
      },
    ]);
    cloud().deployments.set(shopWithDatabaseStory());

    const banner = await readBanner("dep-shop-2", "/rollback-banner");
    const answer = await refusalOf(await rollBack("dep-shop-2"));

    assert.deepEqual(
      banner?.actions?.map(({ label, confirm }) => [
        label,
        confirm?.description,
      ]),
      [
        [
          "Roll back",
          "web goes back to the revision of #2. The traffic of production switches at once.",
        ],
      ],
    );
    assert.deepEqual(answer, { status: 200, error: null });
    assert.deepEqual(cloud().deployments.rollbacks, [
      { serviceId: "svc-shop-web", revisionId: "rev-shop-web-2" },
    ]);
  });

  it("answers rollback_partial when a service fails after another moved, and a retry moves only the services left", async () => {
    await connectProject(cloud());
    cloud().deployments.failRollbacks(WORKER, 1);

    const first = await refusalOf(await rollBack("dep-production-2"));
    const second = await refusalOf(await rollBack("dep-production-2"));

    assert.deepEqual(first, { status: 409, error: "rollback_partial" });
    assert.deepEqual(second, { status: 200, error: null });
    assert.deepEqual(movedServices(cloud()), [WEB, WORKER, WORKER]);
  });

  for (const refusal of REFUSALS) {
    it(`refuses ${refusal.case} before any rollback, in words the dashboard shows`, async () => {
      await connectProject(cloud());
      if (refusal.story) cloud().deployments.set(refusal.story());

      const answer = await rollBack(refusal.deploymentId);
      const { message } = messageSchema.parse(await answer.json());

      assert.deepEqual(
        [answer.status, englishText(message)],
        [409, refusal.text],
      );
      assert.deepEqual(movedServices(cloud()), []);
    });
  }
});

describe("Rollback requests", () => {
  const cloud = withMockCloud();

  it("rolls back without reading the deployment from the Cloud", async () => {
    await connectProject(cloud());

    const answer = await refusalOf(await rollBack("dep-production-2"));

    assert.deepEqual(answer, { status: 200, error: null });
    assert.ok(
      !cloud().requests.includes("GET /api/cloud/deployments/dep-production-2"),
    );
  });

  it("answers cloud_refused, not cloud_unreachable, when the Cloud refuses to move the first service", async () => {
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => request.endsWith("/rollback"),
      status: 409,
      code: "cloud.errors.deployments.not_rollable",
    });

    const answer = await refusalOf(await rollBack("dep-production-2"));

    assert.deepEqual(answer, { status: 409, error: "cloud_refused" });
  });
});
