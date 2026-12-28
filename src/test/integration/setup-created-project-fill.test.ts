import assert from "node:assert/strict";
import { eventually, signIn, withMockCloud } from "../helpers/connection";
import {
  apply,
  bannerSchema,
  DASHBOARD_DOCKERFILE,
  held,
  lacksOnThePlan,
  OVERRIDES,
  secretOf,
  STARTER_CATALOG,
  STARTER_DOCKERFILE,
  STARTER_MODULES,
  steps,
} from "../helpers/managed-production";
import { postTo, readRoute } from "../helpers/pages";
import { removeProjectConfig, writeProjectConfig } from "../helpers/project";
import { PUBLISH_REQUEST, requestPublish } from "../helpers/publishing";
import {
  newGitHubRepository,
  originBranch,
  type TestRepository,
  writeFiles,
} from "../helpers/repository";
import type { MockCloud } from "../mock-cloud";
import { openAddress } from "../mock-cloud-services";

const PROJECT = "prj-acme-blog";
const READ_OF_PROJECT = `GET /api/cloud/projects/${PROJECT}`;
const READ_OF_ENVIRONMENTS = `${READ_OF_PROJECT}/environments`;
const STAGES = ["production", "staging"] as const;

async function planNewProject(): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  await postTo("setup", "/plan/stages", { preview: false, staging: true });
}

function environmentId(cloud: MockCloud, name: string): string {
  const found = cloud.environmentsOf(PROJECT).find((one) => one.name === name);
  assert.ok(found, `The project has no ${name}`);
  return found.id;
}

/** What the app of the environment `name` holds, as {@link held} reads it. */
function appHolds(cloud: MockCloud, name: string): Record<string, string> {
  return held(cloud, `svc-${environmentId(cloud, name)}-app`);
}

describe("First-run setup of a project it creates, from a DMS signed in to AntelopeJS Cloud", () => {
  const cloud = withMockCloud();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await newGitHubRepository();
    await writeFiles(repository.path, {
      [DASHBOARD_DOCKERFILE]: STARTER_DOCKERFILE,
      "pages/quotes.ts": "quotes\n",
    });
    await writeProjectConfig(STARTER_MODULES, OVERRIDES);
    cloud().setCatalog(STARTER_CATALOG);
    await signIn(cloud());
    await planNewProject();
  });
  afterEach(removeProjectConfig);

  it("gives Production and the stage it creates their database, the app's connection to it and the secrets the app starts on", async () => {
    await apply();

    for (const name of STAGES) {
      const services = cloud()
        .servicesOf(PROJECT)
        .filter(({ environment }) => environment === name)
        .map(({ service }) => service);
      const app = appHolds(cloud(), name);
      const database = `svc-${environmentId(cloud(), name)}-mongodb`;
      assert.ok(services.includes("mongodb"), `${name}: ${services.join()}`);
      assert.equal(app.MONGODB_URL, `follows ${database} MONGO_URL`, name);
      for (const key of ["JWT_SECRET", "AUTH_JWT_SECRET", "DMS_SETUP_TOKEN"]) {
        assert.equal(app[key], "secret", `${name} ${key}`);
      }
    }
  });

  it("gives the stage it creates a database AntelopeJS Cloud delivers, its own addresses and its own secrets, none of Production's", async () => {
    await apply();

    const production = appHolds(cloud(), "production");
    const staging = appHolds(cloud(), "staging");
    const appOf = (name: string) => `svc-${environmentId(cloud(), name)}-app`;
    assert.deepEqual(cloud().undeliveredDatabases(), []);
    assert.equal(
      staging.API_PUBLIC_BASE_URL,
      openAddress("acme-blog", "staging"),
    );
    assert.notEqual(
      staging.API_PUBLIC_BASE_URL,
      production.API_PUBLIC_BASE_URL,
    );
    for (const key of ["JWT_SECRET", "AUTH_JWT_SECRET", "DMS_SETUP_TOKEN"]) {
      assert.notEqual(
        secretOf(cloud(), appOf("staging"), key),
        secretOf(cloud(), appOf("production"), key),
        key,
      );
    }
  });

  it("reads every step done only once AntelopeJS Cloud holds all of it", async () => {
    await apply();
    const filled = await steps();
    cloud().setEnvironmentResources(environmentId(cloud(), "staging"), []);

    const lacking = await lacksOnThePlan();

    assert.deepEqual(filled, ["Done", "Done", "Done", "Done", "Done", "Done"]);
    assert.deepEqual(lacking, [["Staging · MongoDB 8.0", "To create"]]);
    assert.notDeepEqual(await steps(), filled);
  });

  it("lists the environments while AntelopeJS Cloud still answers for the project", async () => {
    await apply();
    const together = [READ_OF_PROJECT, READ_OF_ENVIRONMENTS];
    const earlier = cloud().requests.length;
    const release = cloud().holdAnswers(
      (request) => request === READ_OF_PROJECT,
    );

    const reading = steps();
    const beforeAnswer = await eventually(
      async () => cloud().requests.slice(earlier),
      (requests) => together.every((one) => requests.includes(one)),
    );
    release();

    assert.deepEqual(await reading, Array(6).fill("Done"));
    assert.deepEqual(
      together.filter((one) => !beforeAnswer.includes(one)),
      [],
    );
  });

  it("says on its last step that applying publishes no version, and where one is published", async () => {
    await apply();

    const done = await readRoute("setup", "/step", bannerSchema);

    assert.equal(done?.title, "acme-blog is ready on AntelopeJS Cloud");
    assert.match(
      done?.description ?? "",
      /Applying the plan publishes no version: publish one from Unpublished changes/,
    );
  });

  it("refuses a publish to a stage that lost its database before any git write, and points at First-run setup", async () => {
    await apply();
    cloud().setEnvironmentResources(environmentId(cloud(), "staging"), []);

    const refused = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: "staging",
    });

    assert.equal(refused.status, 409);
    assert.equal(refused.refusal?.code, "environment_incomplete");
    assert.match(
      refused.refusal?.message ?? "",
      /^Staging cannot start yet: it lacks its MongoDB 8\.0\..*First-run setup/s,
    );
    assert.equal(await originBranch(repository.path, "env/staging"), null);
  });
});
