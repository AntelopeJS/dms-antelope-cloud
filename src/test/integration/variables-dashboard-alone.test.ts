import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import {
  apiModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository, writeFiles } from "../helpers/repository";
import { listRows, readDialog, readRoute } from "../helpers/variables";

const PROJECT = "prj-acme-shop";
const DASHBOARD_DOCKERFILE = "frontend.Dockerfile";
const STARTER = 'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';

const MODULES = {
  api: apiModule(5010),
  dms: packageModule("@antelopejs/dms"),
};

const OVERRIDES = {
  API_PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
  AUTH_JWT_SECRET: "modules.dms.config.auth.jwtSecret",
};

const dialogSchema = z.object({
  title: z.string(),
  impact: z.array(z.object({ label: z.string() })).default([]),
});

/** What Production lacks on the page: each missing row's service, when it names one, and its key. */
async function missingOnProduction(): Promise<string[]> {
  return (await listRows())
    .filter(
      ({ state, environmentName }) =>
        state === "missing" && environmentName === "production",
    )
    .map(({ location, key }) => `${location}: ${key}`)
    .sort();
}

describe("Variables page of a Production that holds only the dashboard, as a half-applied project does", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    const repository = await newGitHubRepository();
    await writeFiles(repository.path, { [DASHBOARD_DOCKERFILE]: STARTER });
    await writeProjectConfig(MODULES, OVERRIDES);
    await signIn(cloud());
    cloud().setEnvironments(PROJECT, [
      {
        id: "env-development",
        name: "development",
        branch: null,
        services: [{ name: "app", dockerfilePath: "dev.Dockerfile" }],
      },
      {
        id: "env-production",
        name: "production",
        branch: "env/production",
        isProtected: true,
        services: [{ name: "dashboard", dockerfilePath: DASHBOARD_DOCKERFILE }],
      },
    ]);
    await postRoute("/project", { projectId: PROJECT });
  });
  afterEach(removeProjectConfig);

  it("lists what the dashboard lacks as its own and the app's variables as the environment's, not as the lone service's", async () => {
    assert.deepEqual(await missingOnProduction(), [
      "production · dashboard · not set: DMS_API_BASE_URL",
      "production · dashboard · not set: DMS_BOOTSTRAP_SECRET",
      "production · dashboard · not set: DMS_CLIENT_BASE_URL",
      "production · dashboard · not set: DMS_HTML_RENDER_SECRET",
      "production · dashboard · not set: DMS_SESSION_SECRET",
      "production · not set: API_PUBLIC_BASE_URL",
      "production · not set: AUTH_JWT_SECRET",
    ]);
  });

  it("says in the Remove dialog of a missing row that it has no value, whether the environment or its dashboard lacks it", async () => {
    const dashboard = "svc-env-production-dashboard";
    const dialogs = [
      await readDialog(
        "/variables/e.env-production.AUTH_JWT_SECRET/remove-dialog",
      ),
      await readDialog(
        `/variables/m.${dashboard}.DMS_SESSION_SECRET/remove-dialog`,
      ),
    ];

    assert.deepEqual(
      dialogs.map(({ title, blocked }) => [title, blocked]),
      [
        ["AUTH_JWT_SECRET has no value on production", true],
        ["DMS_SESSION_SECRET has no value on production", true],
      ],
    );
  });

  it("offers only the dashboard's own values, and none of the app's on it", async () => {
    const dialog = await readRoute(
      "/decided-dialog?environment=env-production",
      dialogSchema,
    );

    assert.deepEqual(
      dialog.impact.map(({ label }) => label),
      [
        "dashboard · DMS_SESSION_SECRET: a secret generated now",
        "dashboard · DMS_CLIENT_IP_HEADER: X-Client-IP",
        "dashboard · DMS_API_BASE_URL: the app has no address yet: open it on the Environments page",
        "dashboard · DMS_CLIENT_BASE_URL: the dashboard has no address yet: add or open it on the Environments page",
        "dashboard · DMS_BOOTSTRAP_SECRET: yours to set, on its row",
        "dashboard · DMS_HTML_RENDER_SECRET: yours to set, on its row",
      ],
    );
  });
});
