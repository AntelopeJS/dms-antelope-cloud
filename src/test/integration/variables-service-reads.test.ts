import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { callApi, ownerToken } from "../helpers/api";
import {
  eventually,
  postRoute,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { packageModule, withProjectModules } from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { RUNNING_MONGODB } from "../helpers/resources";
import {
  heldBy,
  PROJECT_ID,
  postVariables,
  variablesPath,
} from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PRODUCTION = "env-production";
const APP = `svc-${PRODUCTION}-app`;
const APP_SETTINGS = `GET /api/cloud/services/${APP}/settings`;
const DATABASE_SETTINGS = `GET /api/cloud/services/svc-${PRODUCTION}-mongodb/settings`;
const OF_PRODUCTION = `GET /api/cloud/projects/${PROJECT_ID}/environments/${PRODUCTION}`;
const RESOURCES_READ = `${OF_PRODUCTION}/resources`;
const VARIABLES_READ = `${OF_PRODUCTION}/variables`;
const VOLUME = { name: "uploads", mountPath: "/srv/uploads", sizeGb: 1 };
/** More answers to lose than one page's reads ask for. */
const LOST = 100;
const INVALID_TOKEN = "cloud.errors.auth.invalid_token";
/** Longer than the module takes to send a read and hear a prompt answer. */
const HELD_MS = 500;

/** Signs in on a Production that runs an app with a volume and a database. */
async function online(mock: MockCloud): Promise<void> {
  await newGitHubRepository();
  await signIn(mock);
  mock.setEnvironments(PROJECT_ID, [
    {
      id: PRODUCTION,
      name: "production",
      services: [
        { name: "app", volume: VOLUME },
        { name: "mongodb", managed: true },
      ],
    },
  ]);
  mock.setEnvironmentResources(PRODUCTION, [RUNNING_MONGODB]);
  await postRoute("/project", { projectId: PROJECT_ID });
}

/** The status and body the banner and the rows of the Variables page answer. */
async function pageAnswer(): Promise<string[]> {
  const token = await ownerToken();
  return Promise.all(
    ["/status", "/list"].map(async (route) => {
      const answer = await callApi(variablesPath(route), token);
      return `${answer.status} ${await answer.text()}`;
    }),
  );
}

/** Answers `request` with `status` and the error `code`, `null` for none. */
function failing(
  mock: MockCloud,
  request: string,
  status: number,
  code: string | null,
): void {
  mock.failRequests({ when: (made) => made === request, status, code });
}

const DATABASE_FAILURES: readonly [string, (mock: MockCloud) => void][] = [
  ["answer 503", (mock) => failing(mock, DATABASE_SETTINGS, 503, null)],
  [
    "answer 401",
    (mock) => failing(mock, DATABASE_SETTINGS, 401, INVALID_TOKEN),
  ],
  [
    "never answer",
    (mock) => {
      mock.holdAnswers((request) => request === DATABASE_SETTINGS);
    },
  ],
];

/** The variables refused or lost, after the settings of the app fail another way. */
const FAILURE_PAIRS: readonly [
  string,
  (mock: MockCloud) => void,
  (mock: MockCloud) => void,
][] = [
  [
    "refuses the variables after the settings of the app do not answer",
    (mock) =>
      failing(mock, VARIABLES_READ, 403, "cloud.errors.access.forbidden"),
    (mock) => mock.loseAnswers(LOST, (request) => request === APP_SETTINGS),
  ],
  [
    "does not answer the variables after it refuses the token for the settings of the app",
    (mock) => mock.loseAnswers(LOST, (request) => request === VARIABLES_READ),
    (mock) => failing(mock, APP_SETTINGS, 401, INVALID_TOKEN),
  ],
];

describe("Variables page reading the services of an environment that runs a database", () => {
  const cloud = withMockCloud();
  withProjectModules(
    { files: packageModule("@antelopejs/file-storage-local") },
    { FILE_STORAGE_PATH: "modules.files.config.storagePath" },
  );

  it("asks for the settings of the services while AntelopeJS Cloud still lists the databases", async () => {
    await online(cloud());
    const release = cloud().holdAnswers(
      (request) => request === RESOURCES_READ,
    );

    const reading = pageAnswer();
    const asked = await eventually(
      async () => cloud().requests.includes(APP_SETTINGS),
      Boolean,
    );
    release();
    await reading;

    assert.ok(asked, "The settings waited for the list of databases");
  });

  for (const [what, fail] of DATABASE_FAILURES) {
    it(`changes nothing on the page and sets the decided values when the settings of a database ${what}`, async () => {
      let unhandled = 0;
      const countUnhandled = (): void => {
        unhandled += 1;
      };
      process.on("unhandledRejection", countUnhandled);
      try {
        await online(cloud());
        const before = await pageAnswer();
        fail(cloud());

        const read = await pageAnswer();
        const decided = await postVariables(
          `/decided?environment=${PRODUCTION}`,
        );
        await sleep(HELD_MS);
        const folder = heldBy(cloud(), APP, "FILE_STORAGE_PATH");

        assert.deepEqual(
          [
            read,
            decided.status,
            folder?.kind === "manual" ? folder.value : undefined,
            unhandled,
          ],
          [before, 200, VOLUME.mountPath, 0],
        );
      } finally {
        process.off("unhandledRejection", countUnhandled);
      }
    });
  }

  for (const [what, last, first] of FAILURE_PAIRS) {
    it(`says what the read of the environment met when AntelopeJS Cloud ${what}`, async () => {
      await online(cloud());
      last(cloud());
      const alone = await pageAnswer();
      last(cloud());
      first(cloud());
      const release = cloud().holdAnswers(
        (request) => request === VARIABLES_READ,
      );

      const reading = pageAnswer();
      await sleep(HELD_MS);
      release();

      assert.deepEqual(await reading, alone);
    });
  }
});
