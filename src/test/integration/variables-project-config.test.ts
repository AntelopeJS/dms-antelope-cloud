import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  connectProject,
  eventually,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { postTo } from "../helpers/pages";
import {
  apiModule,
  holdConfigLoads,
  packageModule,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  heldBy,
  postVariables,
  PROJECT_ID,
  readText,
} from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const ROUTES = ["/status", "/environments", "/list"];
const ENVIRONMENT = "env-live";
const APP = `svc-${ENVIRONMENT}-api`;
const MODULES = {
  ...PROJECT_MODULES,
  api: apiModule(5010),
  dms: packageModule("@antelopejs/dms"),
};
const OVERRIDES = { JWT_SECRET: "modules.dms.config.auth.jwtSecret" };
const GIVEN_TOKEN = "setup-token-another-server-gave-out";
const CONFIG_LOAD_MS = 500;
const CHILD_START_MS = 2_000;

const answerSchema = z.object({ setupToken: z.string().optional() });

/** Reads every route of the Variables page at once, as a page load does. */
function loadPage(): Promise<string[]> {
  return Promise.all(ROUTES.map(readText));
}

/** Sets `key` on `serviceId` straight on the mock, as another server does. */
async function setElsewhere(
  mock: MockCloud,
  serviceId: string,
  key: string,
  value: string,
): Promise<void> {
  const state = z
    .object({ variables: z.array(z.unknown()) })
    .passthrough()
    .parse(await (await fetch(`${mock.origin}/__mock/variables`)).json());
  const set = await fetch(`${mock.origin}/__mock/variables`, {
    method: "POST",
    body: JSON.stringify({
      ...state,
      variables: [
        ...state.variables,
        { kind: "manual", serviceId, key, secret: true, value },
      ],
    }),
  });
  if (!set.ok) throw new Error("The mock did not take the variable");
}

describe("Variables page reads the project's config", () => {
  const cloud = withMockCloud();

  afterEach(removeProjectConfig);

  it("asks AntelopeJS Cloud while the config loads, and loads it once for the page", async () => {
    await writeProjectConfig(PROJECT_MODULES);
    await connectProject(cloud());
    const loads = await holdConfigLoads(PROJECT_MODULES);
    const asked = cloud().requests.length;
    const releaseAnswers = cloud().holdAnswers(() => true);

    const loading = loadPage();
    const [requests, started] = await eventually(
      async () => [cloud().requests.length - asked, await loads.started()],
      ([sent, count]) => sent > 0 && count > 0,
    );
    releaseAnswers();
    await loads.release();
    await loading;

    assert.deepEqual(
      [requests > 0, started, await loads.started()],
      [true, 1, 1],
    );
  });

  it("loads no config for a workspace signed out or without a project", async () => {
    const loads = await holdConfigLoads(PROJECT_MODULES);
    await loads.release();

    await loadPage();
    await signIn(cloud());
    await loadPage();
    await sleep(CHILD_START_MS);

    assert.equal(await loads.started(), 0);
  });

  it("never replaces a setup token another server sets while the config loads for the decided values", async () => {
    await writeProjectConfig(MODULES, OVERRIDES);
    cloud().setEnvironments(PROJECT_ID, [
      { id: ENVIRONMENT, name: "production", services: ["api"] },
    ]);
    await connectProject(cloud());
    const address = await postTo(
      "environments",
      `/address?environment=${ENVIRONMENT}`,
    );
    assert.ok(address.ok);
    const loads = await holdConfigLoads(MODULES, OVERRIDES);

    const deciding = postVariables(`/decided?environment=${ENVIRONMENT}`);
    await eventually(
      () => loads.started(),
      (count) => count > 0,
    );
    await sleep(CONFIG_LOAD_MS);
    await setElsewhere(cloud(), APP, "DMS_SETUP_TOKEN", GIVEN_TOKEN);
    await loads.release();
    const response = await deciding;
    const answer = answerSchema.parse(await response.json());

    const token = heldBy(cloud(), APP, "DMS_SETUP_TOKEN");
    assert.deepEqual(
      [
        response.status,
        token?.kind === "manual" ? token.value : undefined,
        answer.setupToken,
      ],
      [200, GIVEN_TOKEN, undefined],
    );
  });
});
