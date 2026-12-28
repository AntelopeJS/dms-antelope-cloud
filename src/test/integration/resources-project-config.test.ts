import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { callApi, ownerToken } from "../helpers/api";
import {
  connectProject,
  eventually,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import {
  holdConfigLoads,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { resourcesPath } from "../helpers/resources";

const CHILD_START_MS = 2_000;
const ROUTES = [
  "/state",
  "/banner",
  "/environments",
  "/cards",
  "/derived",
  "/limits",
];

/** Reads every route of the Resources page at once, as a page load does, and gives each status. */
async function loadPage(): Promise<number[]> {
  const token = await ownerToken();
  return Promise.all(
    ROUTES.map(async (route) => {
      const response = await callApi(resourcesPath(route), token);
      await response.text();
      return response.status;
    }),
  );
}

describe("Resources page reads the project's config", () => {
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
    const statuses = await loading;

    assert.deepEqual(
      [requests > 0, started, statuses, await loads.started()],
      [true, 1, ROUTES.map(() => 200), 1],
    );
  });

  it("answers 500 on every route of a project without a config file, whether AntelopeJS Cloud answers or not, and leaves no rejection unhandled", async () => {
    let unhandled = 0;
    const countUnhandled = (): void => {
      unhandled += 1;
    };
    process.on("unhandledRejection", countUnhandled);
    try {
      await writeProjectConfig(PROJECT_MODULES);
      await connectProject(cloud());
      await removeProjectConfig();

      const answered = await loadPage();
      await cloud().close();
      const unreachable = await loadPage();

      assert.deepEqual(
        [answered, unreachable, unhandled],
        [ROUTES.map(() => 500), ROUTES.map(() => 500), 0],
      );
    } finally {
      process.off("unhandledRejection", countUnhandled);
    }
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
});
