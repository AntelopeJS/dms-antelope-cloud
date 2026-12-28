import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { packageModule, withProjectModules } from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { RUNNING_MONGODB } from "../helpers/resources";
import { PROJECT_ID, readRoute } from "../helpers/variables";
import type { MockEnvironmentInput } from "../mock-cloud";

const PRODUCTION = "env-production";
const DIALOG = `/decided-dialog?environment=${PRODUCTION}`;
const APP_SETTINGS = `GET /api/cloud/services/svc-${PRODUCTION}-app/settings`;
const VOLUME = { name: "uploads", mountPath: "/srv/uploads", sizeGb: 1 };
const DATABASE_VOLUME = { name: "data", mountPath: "/data/db", sizeGb: 5 };
const DASHBOARD = {
  name: "dashboard",
  dockerfilePath: "frontend.Dockerfile",
};
const ON_THE_VOLUME = `app · FILE_STORAGE_PATH: ${VOLUME.mountPath}`;
const NEEDS_A_VOLUME =
  "app · FILE_STORAGE_PATH: the app can't start until this names a folder on a persistent, writable volume";
const ON_THE_DASHBOARD = "dashboard · DMS_CLIENT_IP_HEADER: X-Client-IP";

type Services = NonNullable<MockEnvironmentInput["services"]>;

const dialogSchema = z.object({
  title: z.string(),
  blocked: z.boolean().optional(),
  impact: z.array(z.object({ label: z.string() })).default([]),
});

/** What the dialog says of the folder the app's files go to, and of the header only a dashboard reads. */
async function decidedLines(): Promise<string[]> {
  const { impact } = await readRoute(DIALOG, dialogSchema);
  return impact
    .map(({ label }) => label)
    .filter((label) => /FILE_STORAGE_PATH|CLIENT_IP_HEADER/.test(label));
}

describe("Variables page of a project that keeps files on its app's disk", () => {
  const cloud = withMockCloud();
  withProjectModules(
    { files: packageModule("@antelopejs/file-storage-local") },
    { FILE_STORAGE_PATH: "modules.files.config.storagePath" },
  );

  async function online(services: Services): Promise<void> {
    await newGitHubRepository();
    await signIn(cloud());
    cloud().setEnvironments(PROJECT_ID, [
      { id: PRODUCTION, name: "production", services },
      { id: "env-preview", name: "preview", services: ["app"] },
    ]);
    cloud().setEnvironmentResources(PRODUCTION, [RUNNING_MONGODB]);
    await postRoute("/project", { projectId: PROJECT_ID });
  }

  it("asks once for the settings of each service, and names the folder of the app's volume", async () => {
    await online([
      { name: "app", volume: VOLUME },
      DASHBOARD,
      { name: "mongodb", managed: true },
    ]);

    const earlier = cloud().requests.length;
    await readRoute("/list", z.unknown());
    const read = cloud()
      .requests.slice(earlier)
      .filter((request) => request.endsWith("/settings"))
      .sort();

    assert.deepEqual(read, [
      "GET /api/cloud/services/svc-env-preview-app/settings",
      APP_SETTINGS,
      `GET /api/cloud/services/svc-${PRODUCTION}-dashboard/settings`,
      `GET /api/cloud/services/svc-${PRODUCTION}-mongodb/settings`,
    ]);
    assert.deepEqual(await decidedLines(), [ON_THE_VOLUME, ON_THE_DASHBOARD]);
  });

  it("asks for a volume on an app that has none, not taking the one of its database or its dashboard", async () => {
    await online([
      { name: "mongodb", managed: true, volume: DATABASE_VOLUME },
      { ...DASHBOARD, volume: VOLUME },
      "app",
    ]);

    const [header, folder, ...others] = await decidedLines();

    assert.ok(folder.startsWith(NEEDS_A_VOLUME), folder);
    assert.deepEqual([header, others], [ON_THE_DASHBOARD, []]);
  });

  it("decides no folder for two apps, though the first has a volume", async () => {
    await online([{ name: "app", volume: VOLUME }, "worker"]);

    assert.deepEqual(await decidedLines(), []);
  });

  it("knows the app and the dashboard by name and no volume when AntelopeJS Cloud refuses their settings", async () => {
    await online([DASHBOARD, { name: "app", volume: VOLUME }]);
    cloud().failRequests({
      when: (request) => request.endsWith("/settings"),
      status: 403,
      code: "cloud.errors.access.forbidden",
    });

    const [header, folder, ...others] = await decidedLines();

    assert.ok(folder.startsWith(NEEDS_A_VOLUME), folder);
    assert.deepEqual([header, others], [ON_THE_DASHBOARD, []]);
  });

  it("shows nothing when AntelopeJS Cloud answers the settings of the app with a 503", async () => {
    await online([{ name: "app", volume: VOLUME }, DASHBOARD]);
    cloud().failRequests({
      when: (request) => request === APP_SETTINGS,
      status: 503,
      code: null,
    });

    const { title, blocked, impact } = await readRoute(DIALOG, dialogSchema);

    assert.deepEqual(
      [title, blocked, impact],
      ["AntelopeJS Cloud did not answer", true, []],
    );
  });
});
