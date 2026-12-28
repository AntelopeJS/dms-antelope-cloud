import assert from "node:assert/strict";
import { eventually } from "../helpers/connection";
import {
  APP,
  apply,
  DEVELOPMENT_ENVIRONMENT,
  EMPTY_PRODUCTION,
  lacksOnThePlan,
  OVERRIDES,
  removeVariable,
  STARTER_MODULES,
  steps,
  withEmptyProduction,
} from "../helpers/managed-production";
import { postTo } from "../helpers/pages";
import { holdConfigLoads } from "../helpers/project";
import { PUBLISH_REQUEST, requestPublish } from "../helpers/publishing";
import type { MockCloud } from "../mock-cloud";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";

const READ_OF_PROJECT = `GET /api/cloud/projects/${PROJECT}`;
const READ_OF_ENVIRONMENTS = `${READ_OF_PROJECT}/environments`;
const READ_OF_LINK = `${READ_OF_PROJECT}/repository`;
const READ_OF_APP_SETTINGS = `GET /api/cloud/services/${APP}/settings`;
const TO_PRODUCTION = { ...PUBLISH_REQUEST, environment: "production" };
const SETTINGS = /^GET \/api\/cloud\/services\/([^/]+)\/settings$/;
const STAGES = ["preview", "staging"].map((name) => ({
  ...EMPTY_PRODUCTION,
  id: `env-${name}`,
  name,
  branch: `env/${name}`,
  isProtected: false,
}));

/** How many times the mock was asked for the list of environments and for the project while `run` ran, and the services whose settings it was asked for, sorted. */
async function readsDuring<T>(
  cloud: MockCloud,
  run: () => Promise<T>,
): Promise<{
  value: T;
  lists: number;
  projects: number;
  settings: string[];
}> {
  const earlier = cloud.requests.length;
  const value = await run();
  const made = cloud.requests.slice(earlier);
  return {
    value,
    lists: made.filter((request) => request === READ_OF_ENVIRONMENTS).length,
    projects: made.filter((request) => request === READ_OF_PROJECT).length,
    settings: made
      .flatMap((request) => SETTINGS.exec(request)?.slice(1) ?? [])
      .sort(),
  };
}

describe("Reads of a managed project whose environments the plan filled", () => {
  const cloud = withEmptyProduction();

  it("lists the environments once and asks once for the settings of each app, dashboard and database for a plan of Production, Preview and Staging", async () => {
    cloud().setEnvironments(PROJECT, [
      DEVELOPMENT_ENVIRONMENT,
      EMPTY_PRODUCTION,
      ...STAGES,
    ]);
    const planned = await postTo("setup", "/plan/stages", {
      preview: true,
      staging: true,
    });
    assert.equal(planned.status, 200, await planned.clone().text());
    await apply();

    const { value, lists, projects, settings } = await readsDuring(
      cloud(),
      lacksOnThePlan,
    );

    assert.deepEqual(value, []);
    assert.equal(lists, 1);
    assert.ok(projects <= 2, `The plan read the project ${projects} times`);
    assert.deepEqual(
      settings,
      ["preview", "production", "staging"].flatMap((name) => [
        `svc-env-${name}-app`,
        `svc-env-${name}-dashboard`,
        `svc-env-${name}-mongodb`,
      ]),
    );
  });

  it("lists the environments once and reads the project once to refuse a publish, beside the list the publish starts with", async () => {
    await apply();
    await removeVariable(cloud(), APP, "JWT_SECRET");

    const { value, lists, projects } = await readsDuring(cloud(), () =>
      requestPublish(TO_PRODUCTION),
    );

    assert.equal(value.status, 409);
    assert.equal(value.refusal?.code, "environment_incomplete");
    assert.equal(lists, 2);
    assert.equal(projects, 1);
  });
});

describe("Reads of the setup steps while the project's config loads", () => {
  const cloud = withEmptyProduction();

  it("lists the environments while the project's config loads, and loads it once for the steps", async () => {
    const loads = await holdConfigLoads(STARTER_MODULES, OVERRIDES);

    const reading = steps();
    const [listed, started] = await eventually(
      async () => [
        cloud().requests.includes(READ_OF_ENVIRONMENTS),
        await loads.started(),
      ],
      ([asked, count]) => asked === true && count === 1,
    );
    await loads.release();
    await reading;

    assert.deepEqual([listed, started, await loads.started()], [true, 1, 1]);
  });
});

describe("Reads of a managed project AntelopeJS Cloud answers in part", () => {
  const cloud = withEmptyProduction();

  it("reads the project and its repository link at the same time, before AntelopeJS Cloud answers either", async () => {
    const together = [READ_OF_PROJECT, READ_OF_LINK];
    const release = cloud().holdAnswers((request) =>
      together.includes(request),
    );

    const reading = steps();
    const beforeAnswer = await eventually(
      async () => [...cloud().requests],
      (requests) => together.every((one) => requests.includes(one)),
    );
    release();
    await reading;

    assert.deepEqual([...beforeAnswer].sort(), together);
  });

  it("plans a Production that does not exist without the read of the project", async () => {
    cloud().setEnvironments(PROJECT, [DEVELOPMENT_ENVIRONMENT]);
    const answered = await lacksOnThePlan();
    cloud().failRequests({
      when: (request) => request === READ_OF_PROJECT,
      status: 503,
      code: null,
    });

    const failed = await lacksOnThePlan();

    assert.equal(answered.length, 1);
    assert.deepEqual(failed, answered);
  });

  it("refuses a publish with what AntelopeJS Cloud answered to a failed read of the project", async () => {
    cloud().failRequests({
      when: (request) => request === READ_OF_PROJECT,
      status: 503,
      code: "cloud.errors.unavailable",
    });

    const { status, refusal } = await requestPublish(TO_PRODUCTION);

    assert.equal(status, 409);
    assert.equal(refusal?.code, "environment_unconfirmed");
    assert.match(
      refusal?.message ?? "",
      /answered 503 cloud\.errors\.unavailable/,
    );
  });

  it("plans a volume for an app whose settings AntelopeJS Cloud refuses to read", async () => {
    await apply();
    const read = await lacksOnThePlan();
    cloud().failRequests({
      when: (request) => request === READ_OF_APP_SETTINGS,
      status: 403,
      code: "cloud.errors.access.forbidden",
    });

    const refused = await lacksOnThePlan();

    assert.deepEqual(read, []);
    assert.deepEqual(refused, [["Production · App volume", "To attach"]]);
  });

  it("refuses a publish with what AntelopeJS Cloud answered to a failed read of the app's settings", async () => {
    await apply();
    cloud().failRequests({
      when: (request) => request === READ_OF_APP_SETTINGS,
      status: 503,
      code: "cloud.errors.unavailable",
    });

    const { status, refusal } = await requestPublish(TO_PRODUCTION);

    assert.equal(status, 409);
    assert.equal(refusal?.code, "environment_unconfirmed");
    assert.match(
      refusal?.message ?? "",
      /answered 503 cloud\.errors\.unavailable/,
    );
  });

  it("refuses a publish to an environment AntelopeJS Cloud stopped listing as one it does not list, though the read of the project fails", async () => {
    let lists = 0;
    cloud().failRequests({
      when: (request) => {
        if (request === READ_OF_ENVIRONMENTS) lists += 1;
        if (lists === 2) {
          cloud().setEnvironments(PROJECT, [DEVELOPMENT_ENVIRONMENT]);
        }
        return request === READ_OF_PROJECT;
      },
      status: 503,
      code: null,
    });

    const { status, refusal } = await requestPublish(TO_PRODUCTION);

    assert.equal(status, 409);
    assert.equal(refusal?.code, "unknown_environment");
  });

  it("says AntelopeJS Cloud does not know an environment that is in the list and not in the project, and refuses the publish", async () => {
    cloud().failRequests({
      when: (request) => {
        if (request === READ_OF_PROJECT) {
          cloud().setEnvironments(PROJECT, [DEVELOPMENT_ENVIRONMENT]);
        }
        if (request === READ_OF_ENVIRONMENTS) {
          cloud().setEnvironments(PROJECT, [
            DEVELOPMENT_ENVIRONMENT,
            EMPTY_PRODUCTION,
          ]);
        }
        return false;
      },
      status: 500,
      code: null,
    });

    const { status, refusal } = await requestPublish(TO_PRODUCTION);

    assert.equal(status, 409);
    assert.equal(refusal?.code, "environment_unconfirmed");
    assert.match(
      refusal?.message ?? "",
      /answered 404 cloud\.errors\.project\.unknown_environment/,
    );
  });
});
