import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  APP_ADDRESS,
  apply,
  bannerSchema,
  DASHBOARD_DOCKERFILE,
  DASHBOARD_PORT,
  DEVELOPMENT_ENVIRONMENT,
  EMPTY_PRODUCTION,
  productionRepository,
  steps,
  withEmptyProduction,
} from "../helpers/managed-production";
import { eventually } from "../helpers/connection";
import { readRoute } from "../helpers/pages";
import {
  beforeOriginAnswers,
  commitAll,
  git,
  tagRelease,
  WORK_BRANCH,
  writeFiles,
} from "../helpers/repository";
import type { MockCloud } from "../mock-cloud";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";

const BRANCH = "env/production";
const PROMOTION = /^POST .*\/environments\/env-production\/promotion$/;
const VARIABLE_WRITE = /^PUT .*\/environments\/env-production\/.*\/variables\//;
const REFUSED_PROMOTION = "cloud.errors.promotion.no_target_services";
const SERVICE_LIMIT = "cloud.errors.resources.over_service_limit";

const planSchema = z.object({
  items: z.array(
    z.object({ id: z.string(), label: z.string(), value: z.string() }),
  ),
});

/** What the plan says it deploys: each row's label and value. */
async function deploysOnThePlan(): Promise<[string, string][]> {
  const { items } = await readRoute("setup", "/plan", planSchema);
  return items
    .filter(({ id }) => id.startsWith("deploy:"))
    .map(({ label, value }) => [label, value]);
}

function promotionsOf(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => PROMOTION.test(request));
}

/**
 * Commits the work tree and puts the commit on origin's `env/production`, as
 * the first publish of a project did, tagged `release/v1` or not. Answers the
 * commit.
 */
async function publishedFirstVersion(tagged: boolean): Promise<string> {
  const { path } = productionRepository();
  await writeFiles(path, { "version.txt": "v1\n" });
  const commit = await commitAll(path, "Version 1");
  if (tagged) await tagRelease(path, 1);
  await git(
    path,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    `${commit}:refs/heads/${BRANCH}`,
  );
  return commit;
}

/** A Production that holds the dashboard alone, which Cloud built once and failed, as on staging. */
function holdDashboardAlone(cloud: MockCloud, commit: string): void {
  cloud.setEnvironments(PROJECT, [
    DEVELOPMENT_ENVIRONMENT,
    {
      ...EMPTY_PRODUCTION,
      url: APP_ADDRESS,
      services: [
        {
          name: "dashboard",
          dockerfilePath: DASHBOARD_DOCKERFILE,
          port: DASHBOARD_PORT,
          isPublic: true,
        },
      ],
      target: { number: 1, status: "failed" as const, commit },
    },
  ]);
}

function productionDeployment(cloud: MockCloud): {
  id: string;
  commit: string | null;
} | null {
  const production = cloud
    .environmentsOf(PROJECT)
    .find(({ name }) => name === "production");
  return production?.target ?? null;
}

describe("First-run setup of a managed project whose env/production on origin already holds a version", () => {
  const cloud = withEmptyProduction();

  it("plans the deployment of the version the branch holds once the services exist", async () => {
    holdDashboardAlone(cloud(), await publishedFirstVersion(true));

    assert.deepEqual(await deploysOnThePlan(), [
      ["Production · Deploy", "Deploys v1 once its services exist"],
    ]);
  });

  it("names the branch when no version is tagged at its tip", async () => {
    holdDashboardAlone(cloud(), await publishedFirstVersion(false));

    assert.deepEqual(await deploysOnThePlan(), [
      ["Production · Deploy", "Deploys env/production once its services exist"],
    ]);
  });
});

describe("First-run setup of a managed project that has AntelopeJS Cloud build env/production", () => {
  const cloud = withEmptyProduction();

  it("has AntelopeJS Cloud build the tip of the branch once the apply created the services, and starts no second build while one runs or serves", async () => {
    const commit = await publishedFirstVersion(true);
    holdDashboardAlone(cloud(), commit);

    const { checklist, warning } = await apply();
    const asked = promotionsOf(cloud()).length;
    const deployment = productionDeployment(cloud());
    const again = await apply();
    cloud().deployments.advance(deployment?.id ?? "", "succeeded");
    await apply();

    assert.equal(warning, undefined);
    assert.deepEqual(
      checklist.filter(({ step }) => step === "deploy"),
      [
        {
          step: "deploy",
          name: "production",
          outcome: "started",
          branch: BRANCH,
          commit,
          version: "v1",
        },
      ],
    );
    assert.equal(asked, 1);
    assert.equal(deployment?.commit, commit);
    assert.deepEqual(
      again.checklist.filter(({ step }) => step === "deploy"),
      [{ step: "deploy", name: "production", outcome: "existing" }],
    );
    assert.equal(promotionsOf(cloud()).length, 1);
    assert.deepEqual(await deploysOnThePlan(), []);
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
  });

  it("has AntelopeJS Cloud build an empty Production that was filled, too", async () => {
    const commit = await publishedFirstVersion(true);

    const { checklist } = await apply();

    assert.equal(promotionsOf(cloud()).length, 1);
    assert.equal(productionDeployment(cloud())?.commit, commit);
    assert.equal(checklist.filter(({ step }) => step === "deploy").length, 1);
  });
});

describe("First-run setup of a managed project whose first build is refused or not asked", () => {
  const cloud = withEmptyProduction();

  it("shows a refused build with its status and error code, never says ready, and asks again on the next apply", async () => {
    await publishedFirstVersion(true);
    cloud().failRequests({
      when: (request) => PROMOTION.test(request),
      status: 409,
      code: REFUSED_PROMOTION,
    });

    const { checklist, warning } = await apply();
    const banner = await readRoute("setup", "/step", bannerSchema);
    const refusedSteps = await steps();
    cloud().failRequests(null);
    await apply();

    assert.deepEqual(
      checklist.filter(({ outcome }) => outcome === "failed"),
      [
        {
          step: "deploy",
          name: "production",
          outcome: "failed",
          status: 409,
          code: REFUSED_PROMOTION,
        },
      ],
    );
    assert.match(warning ?? "", new RegExp(`409 ${REFUSED_PROMOTION}`));
    assert.deepEqual(refusedSteps, [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);
    assert.doesNotMatch(banner?.title ?? "", /ready/);
    assert.match(banner?.description ?? "", new RegExp(REFUSED_PROMOTION));
    assert.equal(promotionsOf(cloud()).length, 2);
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
  });

  it("reports a closing read AntelopeJS Cloud failed as not confirmed, instead of an environment that lacks nothing", async () => {
    await publishedFirstVersion(true);
    cloud().failRequests({
      when: (request, earlier) =>
        request.startsWith("GET ") &&
        request.endsWith("/environments/env-production/variables") &&
        earlier.some((one) => PROMOTION.test(one)),
      status: 503,
      code: "cloud.errors.unavailable",
    });

    const { checklist, warning } = await apply();
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      checklist.filter(({ step }) => step === "remaining"),
      [
        {
          step: "remaining",
          name: "production",
          outcome: "unconfirmed",
          status: 503,
          code: "cloud.errors.unavailable",
        },
      ],
    );
    assert.match(
      warning ?? "",
      /Production: AntelopeJS Cloud could not confirm what it holds.*503 cloud\.errors\.unavailable/,
    );
    assert.doesNotMatch(banner?.title ?? "", /ready/);
  });

  it("asks for no build while a step that fills the environment failed", async () => {
    await publishedFirstVersion(true);
    cloud().setTier("free");

    const { checklist } = await apply();

    assert.deepEqual(
      checklist.filter(({ step }) => step === "resources"),
      [
        {
          step: "resources",
          name: "production",
          outcome: "failed",
          status: 409,
          code: SERVICE_LIMIT,
        },
      ],
    );
    assert.deepEqual(
      checklist.filter(({ step }) => step === "deploy"),
      [
        {
          step: "deploy",
          name: "production",
          outcome: "skipped",
          after: "resources",
        },
      ],
    );
    assert.deepEqual(promotionsOf(cloud()), []);
  });
});

describe("First-run setup of a managed project whose origin does not answer", () => {
  const cloud = withEmptyProduction();

  it("says origin did not answer instead of leaving the build out, and asks for it on the next apply", async () => {
    await publishedFirstVersion(true);
    const refuse = (script: string) =>
      beforeOriginAnswers(productionRepository(), "upload-pack", script);
    await refuse("exit 1");

    const { warning } = await apply();
    const unanswered = await steps();
    await refuse("true");
    await apply();

    assert.equal(
      warning,
      "Production: origin did not answer, so its first build could not start. Apply the plan again once it answers.",
    );
    assert.deepEqual(unanswered.slice(3), ["Now", "Waiting", "Waiting"]);
    assert.equal(promotionsOf(cloud()).length, 1);
    assert.deepEqual((await steps()).slice(3), ["Done", "Done", "Done"]);
  });
});

describe("First-run setup of a managed project whose repository git stops reading during the apply", () => {
  const cloud = withEmptyProduction();

  it("says git could not read it instead of leaving the build out, and asks for it on the next apply", async () => {
    await publishedFirstVersion(true);
    const gitFolder = join(productionRepository().path, ".git");
    const isVariableWrite = (request: string) => VARIABLE_WRITE.test(request);
    const release = cloud().holdRequests(isVariableWrite);

    const applying = apply();
    await eventually(
      async () => cloud().requests.some(isVariableWrite),
      (isHeld) => isHeld,
    );
    await rename(gitFolder, `${gitFolder}-away`);
    release();
    const { warning } = await applying;
    await rename(`${gitFolder}-away`, gitFolder);
    const unread = await steps();
    await apply();

    assert.equal(
      warning,
      "Production: git could not read the repository this DMS publishes, so its first build could not start. Apply the plan again once git can read it.",
    );
    assert.deepEqual(unread.slice(3), ["Now", "Waiting", "Waiting"]);
    assert.equal(promotionsOf(cloud()).length, 1);
    assert.deepEqual((await steps()).slice(3), ["Done", "Done", "Done"]);
  });
});

describe("First-run setup of a managed project whose env/production was never published", () => {
  const cloud = withEmptyProduction();

  it("leaves the first build to the first publish: no promotion, no deploy line, and Done", async () => {
    assert.deepEqual(await deploysOnThePlan(), []);

    const { checklist } = await apply();

    assert.deepEqual(promotionsOf(cloud()), []);
    assert.deepEqual(
      checklist.filter(({ step }) => step === "deploy"),
      [],
    );
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
  });
});
