import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { eventually, withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentPath,
  productionHistory,
  PROJECT_ID,
  read,
  readAs,
  readBanner,
  readItems,
} from "../helpers/deployments";
import type { MockDeployment } from "../mock-cloud-deployments";
import { DEFAULT_DEPLOYMENTS } from "../mock-cloud-story";

const PROJECT_ROUTE = `GET /api/cloud/projects/${PROJECT_ID}/deployments`;
const FAILED_DEPLOYMENT = "dep-preview-3";
const FAILED_REQUEST = `GET /api/cloud/deployments/${FAILED_DEPLOYMENT}`;
const BUILD_FAILURE = "pnpm install failed: the lockfile is out of date";
/** Long enough for the deployment's refusal to arrive before the held histories. */
const REFUSAL_LEAD_MS = 300;
/** The link a failed build's banner offers: its log, opened on the deployment's page. */
const BUILD_LOG_LINK = [
  {
    label: "Build log",
    to: "/modules/antelope-cloud/deployment/dep-preview-3?log=build",
  },
];

const failureSchema = z
  .object({
    tone: z.string(),
    title: z.string(),
    description: z.string(),
    actions: z
      .array(z.object({ label: z.string(), to: z.string() }))
      .optional(),
  })
  .nullable();

/** The failure banner of a deployment's page, with the links it offers. */
function readFailure(id: string): Promise<z.infer<typeof failureSchema>> {
  return readAs(deploymentPath(id, "/failure"), failureSchema);
}

function steps(id: string): Promise<string[]> {
  return readItems(id, "/steps");
}

function isHistoryRequest(request: string): boolean {
  return /^GET \/api\/cloud\/services\/[^/]+\/deployments$/u.test(request);
}

function failingBuildStory(): MockDeployment[] {
  return DEFAULT_DEPLOYMENTS.map((deployment) =>
    deployment.id === "dep-preview-5"
      ? { ...deployment, buildFailure: "tsc found 3 errors" }
      : deployment,
  );
}

function refusedStory(failureKey: string): MockDeployment[] {
  return DEFAULT_DEPLOYMENTS.map((deployment) =>
    deployment.id === "dep-production-4"
      ? { ...deployment, failureKey }
      : deployment,
  );
}

async function stepsOnceThey(
  id: string,
  holds: (shown: string[]) => boolean,
): Promise<string[]> {
  return eventually(() => steps(id), holds);
}

describe("Deployment page", () => {
  const cloud = withMockCloud();

  it("shows a failed build at Build image with its summary, the steps after it not attempted, and what the environment still serves", async () => {
    await connectProject(cloud());

    const route = await steps("dep-preview-3");
    const failure = await readFailure("dep-preview-3");

    assert.deepEqual(route, [
      "Queued: Done",
      `Build image: Failed · ${BUILD_FAILURE}`,
      "Health check: Not attempted",
      "Switch traffic: Not attempted",
      "Live: Not attempted",
    ]);
    assert.deepEqual(failure, {
      tone: "error",
      title: "Failed at the build",
      description: `${BUILD_FAILURE}. preview still serves #4.`,
      actions: BUILD_LOG_LINK,
    });
  });

  it("shows a failed health check after a passing build", async () => {
    await connectProject(cloud());

    const route = await steps("dep-production-4");
    const failure = await readFailure("dep-production-4");

    assert.deepEqual(route, [
      "Queued: Done",
      "Build image: Done",
      "Health check: Failed",
      "Switch traffic: Not attempted",
      "Live: Not attempted",
    ]);
    assert.equal(failure?.description, "production still serves #3.");
    assert.equal(failure?.actions, undefined);
  });

  it("follows a running deployment live to Live through its progress stream", async () => {
    await connectProject(cloud());

    const building = await steps("dep-preview-5");
    await eventually(
      async () => cloud().deployments.openStreams,
      (streams) => streams.includes("progress dep-preview-5"),
    );
    cloud().deployments.advance("dep-preview-5", "checking");
    const checking = await stepsOnceThey("dep-preview-5", (shown) =>
      shown.includes("Health check: In progress"),
    );
    cloud().deployments.advance("dep-preview-5", "succeeded");
    const live = await stepsOnceThey("dep-preview-5", (shown) =>
      shown.includes("Live: Done"),
    );

    assert.deepEqual(building.slice(0, 3), [
      "Queued: Done",
      "Build image: In progress",
      "Health check: Waiting",
    ]);
    assert.deepEqual(checking.slice(1, 3), [
      "Build image: Done",
      "Health check: In progress",
    ]);
    assert.ok(live.every((step) => step.endsWith(": Done")));
    assert.deepEqual(
      await eventually(
        async () => cloud().deployments.openStreams,
        (streams) => streams.length === 0,
      ),
      [],
    );
  });

  it("follows a running deployment live to a failed build", async () => {
    await connectProject(cloud());
    cloud().deployments.set(failingBuildStory());

    await steps("dep-preview-5");
    cloud().deployments.advance("dep-preview-5", "failed");
    const failed = await stepsOnceThey("dep-preview-5", (shown) =>
      shown.some((step) => step.startsWith("Build image: Failed")),
    );

    assert.deepEqual(failed.slice(1, 3), [
      "Build image: Failed · tsc found 3 errors",
      "Health check: Not attempted",
    ]);
  });

  it("follows a running deployment live to a failed health check", async () => {
    await connectProject(cloud());

    await steps("dep-preview-5");
    cloud().deployments.advance("dep-preview-5", "checking");
    cloud().deployments.advance("dep-preview-5", "failed");
    const failed = await stepsOnceThey("dep-preview-5", (shown) =>
      shown.includes("Health check: Failed"),
    );

    assert.deepEqual(failed.slice(1, 4), [
      "Build image: Done",
      "Health check: Failed",
      "Switch traffic: Not attempted",
    ]);
  });

  it("answers 404 for a deployment the project did not run, without reading it from the Cloud", async () => {
    await connectProject(cloud());

    const facts = await read(deploymentPath("dep-other-project", "/facts"));

    assert.equal(facts.status, 404);
    assert.ok(
      !cloud().requests.includes(
        "GET /api/cloud/deployments/dep-other-project",
      ),
    );
  });
});

describe("Deployment page read from the Cloud", () => {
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
    assert.equal(unhandledRejections, 0);
  });

  it("asks for the deployment while its services' histories are still unanswered", async () => {
    await connectProject(cloud());
    const release = cloud().holdAnswers(isHistoryRequest);

    const opening = read(deploymentPath(FAILED_DEPLOYMENT, "/facts"));
    const beforeAnswer = await eventually(
      async () => [...cloud().requests],
      (requests) => requests.includes(FAILED_REQUEST),
    );
    release();
    const facts = await opening;

    assert.ok(beforeAnswer.some(isHistoryRequest));
    assert.ok(beforeAnswer.includes(FAILED_REQUEST));
    assert.equal(facts.status, 200);
  });

  it("shows no facts and no build log while a history fails, and both once it answers again", async () => {
    await connectProject(cloud());
    cloud().failRequests({ when: isHistoryRequest, status: 503, code: null });

    const facts = await readItems(FAILED_DEPLOYMENT, "/facts");
    const log = await read(deploymentPath(FAILED_DEPLOYMENT, "/build-log"));
    cloud().failRequests(null);
    const factsAfter = await readItems(FAILED_DEPLOYMENT, "/facts");
    const logAfter = await read(
      deploymentPath(FAILED_DEPLOYMENT, "/build-log"),
    );

    assert.deepEqual(facts, []);
    assert.deepEqual(log, { status: 200, body: { state: "unreachable" } });
    assert.notDeepEqual(factsAfter, []);
    assert.notDeepEqual(logAfter, log);
  });

  it("answers for the failed history, not for the refused deployment, when the refusal comes first", async () => {
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => request === FAILED_REQUEST,
      status: 403,
      code: null,
    });
    cloud().loseAnswers(Number.POSITIVE_INFINITY, isHistoryRequest);
    const release = cloud().holdAnswers(isHistoryRequest);

    const opening = read(deploymentPath(FAILED_DEPLOYMENT, "/build-log"));
    await eventually(
      async () => cloud().requests,
      (requests) => requests.includes(FAILED_REQUEST),
    );
    await sleep(REFUSAL_LEAD_MS);
    release();

    assert.deepEqual(await opening, {
      status: 200,
      body: { state: "unreachable" },
    });
  });
});

describe("Deployment page of a project with more than 100 deployments", () => {
  const cloud = withMockCloud();

  it("shows a deployment older than the newest 100 of the project", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));

    const facts = await read(deploymentPath("dep-many-3", "/facts"));

    assert.equal(facts.status, 200);
  });

  it("reads the project's deployments only up to the page that holds the one opened", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));
    const pagesRead = () =>
      cloud().requests.filter((request) => request === PROJECT_ROUTE).length;

    const start = pagesRead();
    const newest = await read(deploymentPath("dep-many-105", "/facts"));
    const afterNewest = pagesRead();
    const old = await read(deploymentPath("dep-many-3", "/facts"));
    const afterOld = pagesRead();

    assert.deepEqual([newest.status, old.status], [200, 200]);
    assert.equal(afterNewest - start, 1);
    assert.equal(afterOld - afterNewest, 2);
  });

  it("shows a deployment of the newest 100 while the Cloud fails to page further", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));
    cloud().deployments.setLaterPages("refused");

    const facts = await read(deploymentPath("dep-many-105", "/facts"));

    assert.equal(facts.status, 200);
  });

  it("does not say the project never ran a deployment the Cloud failed to page to", async () => {
    await connectProject(cloud());
    cloud().deployments.set(productionHistory(105));
    cloud().deployments.setLaterPages("refused");

    const facts = await read(deploymentPath("dep-many-3", "/facts"));

    assert.notEqual(facts.status, 404);
  });
});

describe("Deployment page of a built image AntelopeJS Cloud did not deploy", () => {
  const cloud = withMockCloud();

  it("says why AntelopeJS Cloud did not deploy a built image, and to deploy again only when the Cloud failed", async () => {
    await connectProject(cloud());

    cloud().deployments.set(refusedStory("cloud.errors.builds.missing_port"));
    const noPort = await readBanner("dep-production-4", "/failure");
    cloud().deployments.set(
      refusedStory("cloud.errors.builds.settlement_failed"),
    );
    const cloudFailed = await readBanner("dep-production-4", "/failure");

    assert.equal(
      noPort?.description,
      "The service has no port, so AntelopeJS Cloud can neither route to it nor check it. Set its port in the AntelopeJS Cloud console, then deploy again. production still serves #3.",
    );
    assert.equal(
      cloudFailed?.description,
      "The image was built, and AntelopeJS Cloud could not deploy it. production still serves #3. AntelopeJS Cloud failed, not your code: deploy the same commit again.",
    );
  });
});
