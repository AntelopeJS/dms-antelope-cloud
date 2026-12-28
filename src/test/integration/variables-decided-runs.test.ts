import assert from "node:assert/strict";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import {
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { heldBy, postVariables, PROJECT_ID } from "../helpers/variables";

const ENVIRONMENT = "env-live";
const ACTION = `/decided?environment=${ENVIRONMENT}`;
const SERVICES = `/api/cloud/projects/${PROJECT_ID}/environments/${ENVIRONMENT}/services`;
const DASHBOARD_WRITE = `PUT ${SERVICES}/svc-${ENVIRONMENT}-dashboard/variables/DMS_BOOTSTRAP_SECRET`;
const APP_REMOVAL = `DELETE ${SERVICES}/svc-${ENVIRONMENT}-api/variables/BOOTSTRAP_SECRET`;

describe("Variables page sets a secret two services share", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    await newGitHubRepository();
    await writeProjectConfig(
      { dms: packageModule("@antelopejs/dms") },
      { BOOTSTRAP_SECRET: "modules.dms.config.frontend.bootstrapSecret" },
    );
    await signIn(cloud());
    cloud().setEnvironments(PROJECT_ID, [
      {
        id: ENVIRONMENT,
        name: "production",
        services: [
          "api",
          { name: "dashboard", dockerfilePath: "frontend.Dockerfile" },
        ],
      },
    ]);
    await postRoute("/project", { projectId: PROJECT_ID });
  });
  afterEach(removeProjectConfig);

  function shared(): (string | undefined)[] {
    return [
      heldBy(cloud(), `svc-${ENVIRONMENT}-api`, "BOOTSTRAP_SECRET"),
      heldBy(cloud(), `svc-${ENVIRONMENT}-dashboard`, "DMS_BOOTSTRAP_SECRET"),
    ].map((held) => (held?.kind === "manual" ? held.value : undefined));
  }

  it("once when two owners ask for it together: the second has nothing left to set", async () => {
    const answers = await Promise.all([
      postVariables(ACTION),
      postVariables(ACTION),
    ]);

    assert.deepEqual(
      new Set(answers.map(({ status }) => status)),
      new Set([200, 409]),
    );
    const [app, dashboard] = shared();
    assert.ok(app);
    assert.equal(app, dashboard);
  });

  for (const [service, key] of [
    ["app", "/BOOTSTRAP_SECRET"],
    ["dashboard", "/DMS_BOOTSTRAP_SECRET"],
  ]) {
    it(`on both when it runs again after the answer to the ${service}'s write was lost`, async () => {
      cloud().loseAnswers(
        1,
        (request) => request.startsWith("PUT") && request.endsWith(key),
      );

      const lost = await postVariables(ACTION);
      const left = shared();
      const again = await postVariables(ACTION);

      assert.deepEqual(
        [lost.status, left, again.status],
        [502, [undefined, undefined], 200],
      );
      const [app, dashboard] = shared();
      assert.ok(app);
      assert.equal(app, dashboard);
    });
  }

  it("on neither when the connection drops on the dashboard's write, then on the app's removal", async () => {
    cloud().loseAnswers(
      2,
      (request) => request === DASHBOARD_WRITE || request === APP_REMOVAL,
      "dropped",
    );

    const lost = await postVariables(ACTION);

    assert.deepEqual([lost.status, shared()], [502, [undefined, undefined]]);
  });

  it("on neither when AntelopeJS Cloud is unavailable the first time it is asked to remove the app's", async () => {
    cloud().loseAnswers(1, (request) => request === DASHBOARD_WRITE);
    cloud().failRequests({
      when: (request, earlier) =>
        request === APP_REMOVAL && !earlier.includes(APP_REMOVAL),
      status: 503,
      code: null,
    });

    const lost = await postVariables(ACTION);

    assert.deepEqual([lost.status, shared()], [502, [undefined, undefined]]);
  });
});
