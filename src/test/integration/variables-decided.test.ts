import assert from "node:assert/strict";
import { SubscribeMessage } from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { CONNECTION_TOPIC } from "../../connection/announce";
import { callApi, memberToken } from "../helpers/api";
import {
  eventually,
  postRoute,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { englishText } from "../helpers/locale";
import {
  moduleDocuments,
  storedDocuments,
  onlyOnMongo,
} from "../helpers/mongo";
import { capturingOutput } from "../helpers/output";
import { postTo } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository, writeFiles } from "../helpers/repository";
import {
  listRows,
  PAGE_ROUTES,
  patchVariables,
  postVariables,
  readBanner,
  readRoute,
  readText,
  variablesPath,
} from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const ENVIRONMENT = "env-live";
const APP = `svc-${ENVIRONMENT}-api`;
const APP_ADDRESS = "https://acme-shop-production.example.test";
const DASHBOARD_ADDRESS = "https://acme-shop-dashboard-production.example.test";
const DOCKERFILE = 'FROM node:24-slim\nCMD ["ajs-dms", "start"]\n';
const GENERATED = /^[0-9a-f]{64}$/;
const DIALOG = `/decided-dialog?environment=${ENVIRONMENT}`;
const ACTION = `/decided?environment=${ENVIRONMENT}`;

const MODULES = {
  ...PROJECT_MODULES,
  api: apiModule(5010),
  dms: packageModule("@antelopejs/dms"),
  mail: packageModule("@antelopejs/smtp"),
};

const OVERRIDES = {
  PUBLIC_BASE_URL: "modules.api.config.publicBaseUrl",
  DMS_CLIENT_BASE_URL: "modules.dms.config.clientBaseUrl",
  JWT_SECRET: "modules.dms.config.auth.jwtSecret",
  BOOTSTRAP_SECRET: "modules.dms.config.frontend.bootstrapSecret",
  HTML_RENDER_SECRET: "modules.dms.config.htmlRender.serviceSecret",
  SMTP_PASSWORD: "modules.mail.config.password",
  STORAGE_PATH: "modules.dms.config.storage.path",
  DATABASE_NAME: "modules.dms.config.database.name",
};

const dialogSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  blocked: z.boolean().optional(),
  impact: z.array(z.object({ label: z.string() })).default([]),
});

const answerSchema = z.object({
  set: z.array(z.object({ service: z.string(), key: z.string() })),
  setupToken: z.string().optional(),
});

const refusalSchema = z.object({ message: z.string() });

/** Puts the project's API online on `production`, and its dashboard when the repository builds one. */
async function online(cloud: MockCloud, dashboard = true): Promise<void> {
  const repository = await newGitHubRepository();
  if (dashboard) {
    await writeFiles(repository.path, { "frontend.Dockerfile": DOCKERFILE });
  }
  await signIn(cloud);
  cloud.setEnvironments(PROJECT, [
    { id: ENVIRONMENT, name: "production", services: ["api"] },
  ]);
  await postRoute("/project", { projectId: PROJECT });
  const query = `?environment=${ENVIRONMENT}`;
  const steps = dashboard ? ["/dashboard", "/address"] : ["/address"];
  for (const step of steps) {
    const done = await postTo("environments", `${step}${query}`);
    if (!done.ok) throw new Error(`${step} answered ${done.status}`);
  }
}

function withDmsProject(): void {
  beforeEach(() => writeProjectConfig(MODULES, OVERRIDES));
  afterEach(removeProjectConfig);
}

/** The id of the dashboard, read from the row of a variable only it reads. */
async function dashboardId(): Promise<string> {
  const key = "DMS_SESSION_SECRET";
  const row = (await listRows()).find((one) => one.key === key);
  if (!row) throw new Error("The page lists no dashboard");
  return row.ref.slice(2, -key.length - 1);
}

/** What a service of the mock holds: each variable's name, and its value. */
function held(cloud: MockCloud, serviceId: string): Map<string, string> {
  return new Map(
    cloud.variables.flatMap((variable): [string, string][] =>
      variable.serviceId === serviceId && variable.kind === "manual"
        ? [[variable.key, variable.value]]
        : [],
    ),
  );
}

/** The values of the secrets the services of the test's environment hold. */
function secrets(cloud: MockCloud, services: readonly string[]): string[] {
  return cloud.variables.flatMap((variable) =>
    services.includes(variable.serviceId) &&
    variable.kind === "manual" &&
    variable.secret
      ? [variable.value]
      : [],
  );
}

async function pageAnswers(): Promise<string[]> {
  const rows = await listRows();
  const routes = [
    ...PAGE_ROUTES,
    DIALOG,
    ...rows.flatMap(({ ref }) => [
      `/variables/${ref}/value-dialog`,
      `/variables/${ref}/remove-dialog`,
    ]),
  ];
  return Promise.all(routes.map(readText));
}

async function refusalOf(response: Response): Promise<[number, string]> {
  const { message } = refusalSchema.parse(await response.json());
  return [response.status, englishText(message) ?? message];
}

describe("Variables page sets what AntelopeJS Cloud can decide", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("lists what each service misses, and offers one action for the environment", async () => {
    await online(cloud());

    const rows = await listRows();
    const banner = await readBanner("/status");

    assert.deepEqual(
      rows
        .filter(({ state }) => state === "missing")
        .map(({ location, key }) => `${location}: ${key}`)
        .sort(),
      [
        "production · api · not set: BOOTSTRAP_SECRET",
        "production · api · not set: DATABASE_NAME",
        "production · api · not set: DMS_CLIENT_BASE_URL",
        "production · api · not set: HTML_RENDER_SECRET",
        "production · api · not set: JWT_SECRET",
        "production · api · not set: PUBLIC_BASE_URL",
        "production · api · not set: SMTP_PASSWORD",
        "production · api · not set: STORAGE_PATH",
        "production · dashboard · not set: DMS_API_BASE_URL",
        "production · dashboard · not set: DMS_BOOTSTRAP_SECRET",
        "production · dashboard · not set: DMS_CLIENT_BASE_URL",
        "production · dashboard · not set: DMS_HTML_RENDER_SECRET",
        "production · dashboard · not set: DMS_SESSION_SECRET",
      ],
    );
    assert.equal(banner?.title, "13 variables have no value on production");
    assert.deepEqual(
      banner?.actions?.map(({ label }) => label),
      ["Set 12 values on production"],
    );
  });

  it("says before it runs what it sets on which service, and what it leaves to the person", async () => {
    await online(cloud());

    const dialog = await readRoute(DIALOG, dialogSchema);

    assert.equal(dialog.title, "Set 12 values on production?");
    assert.notEqual(dialog.blocked, true);
    assert.match(
      dialog.description ?? "",
      /No value a service holds is replaced/,
    );
    assert.deepEqual(
      dialog.impact.map(({ label }) => label),
      [
        `api · PUBLIC_BASE_URL: ${APP_ADDRESS}`,
        `api · DMS_CLIENT_BASE_URL: ${DASHBOARD_ADDRESS}`,
        "api · JWT_SECRET: a secret generated now",
        "api · BOOTSTRAP_SECRET: a secret generated now, the same on api and dashboard",
        "api · HTML_RENDER_SECRET: a secret generated now, the same on api and dashboard",
        `dashboard · DMS_API_BASE_URL: ${APP_ADDRESS}`,
        `dashboard · DMS_CLIENT_BASE_URL: ${DASHBOARD_ADDRESS}`,
        "dashboard · DMS_SESSION_SECRET: a secret generated now",
        "dashboard · DMS_BOOTSTRAP_SECRET: a secret generated now, the same on api and dashboard",
        "dashboard · DMS_HTML_RENDER_SECRET: a secret generated now, the same on api and dashboard",
        "dashboard · DMS_CLIENT_IP_HEADER: X-Client-IP",
        "api · DMS_SETUP_TOKEN: the setup token, generated now and copied to your clipboard, once",
        "api · SMTP_PASSWORD: yours to set, on its row",
        "api · STORAGE_PATH: yours to set, on its row",
        "api · DATABASE_NAME: yours to set, on its row",
      ],
    );
  });
});

describe("Variables page generates the secrets a project owns", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("sets the addresses and generated secrets on the app and the dashboard, the shared secret the same on both, and answers the setup token", async () => {
    await online(cloud());
    const dashboard = await dashboardId();

    const response = await postVariables(ACTION);
    const answer = answerSchema.parse(await response.json());
    const app = held(cloud(), APP);
    const front = held(cloud(), dashboard);

    assert.equal(response.status, 200);
    assert.deepEqual(
      answer.set.map(({ service, key }) => `${service} ${key}`),
      [
        "api PUBLIC_BASE_URL",
        "api DMS_CLIENT_BASE_URL",
        "api JWT_SECRET",
        "dashboard DMS_API_BASE_URL",
        "dashboard DMS_CLIENT_BASE_URL",
        "dashboard DMS_SESSION_SECRET",
        "dashboard DMS_CLIENT_IP_HEADER",
        "api BOOTSTRAP_SECRET",
        "dashboard DMS_BOOTSTRAP_SECRET",
        "api HTML_RENDER_SECRET",
        "dashboard DMS_HTML_RENDER_SECRET",
        "api DMS_SETUP_TOKEN",
      ],
    );
    assert.deepEqual(
      [
        app.get("PUBLIC_BASE_URL"),
        app.get("DMS_CLIENT_BASE_URL"),
        front.get("DMS_API_BASE_URL"),
        front.get("DMS_CLIENT_BASE_URL"),
        front.get("DMS_CLIENT_IP_HEADER"),
      ],
      [
        APP_ADDRESS,
        DASHBOARD_ADDRESS,
        APP_ADDRESS,
        DASHBOARD_ADDRESS,
        "X-Client-IP",
      ],
    );
    const generated = [
      app.get("JWT_SECRET"),
      front.get("DMS_SESSION_SECRET"),
      app.get("BOOTSTRAP_SECRET"),
      app.get("HTML_RENDER_SECRET"),
      app.get("DMS_SETUP_TOKEN"),
    ];
    assert.deepEqual(
      generated.map((value) => GENERATED.test(value ?? "")),
      [true, true, true, true, true],
    );
    assert.equal(new Set(generated).size, 5);
    assert.deepEqual(
      [front.get("DMS_BOOTSTRAP_SECRET"), front.get("DMS_HTML_RENDER_SECRET")],
      [app.get("BOOTSTRAP_SECRET"), app.get("HTML_RENDER_SECRET")],
    );
    assert.equal(answer.setupToken, app.get("DMS_SETUP_TOKEN"));
    assert.deepEqual(
      new Set(secrets(cloud(), [APP, dashboard])),
      new Set([
        ...generated,
        front.get("DMS_BOOTSTRAP_SECRET"),
        front.get("DMS_HTML_RENDER_SECRET"),
      ]),
    );
  });

  it("sets what it can on the one app of an environment without a dashboard, and leaves what a dashboard elsewhere shares", async () => {
    await online(cloud(), false);

    const dialog = await readRoute(DIALOG, dialogSchema);
    const response = await postVariables(ACTION);
    const app = held(cloud(), APP);

    assert.equal(response.status, 200);
    assert.deepEqual(
      dialog.impact
        .map(({ label }) => label)
        .filter((label) => /yours/.test(label)),
      [
        "api · DMS_CLIENT_BASE_URL: yours to set, on its row",
        "api · BOOTSTRAP_SECRET: yours to set, on its row",
        "api · HTML_RENDER_SECRET: yours to set, on its row",
        "api · SMTP_PASSWORD: yours to set, on its row",
        "api · STORAGE_PATH: yours to set, on its row",
        "api · DATABASE_NAME: yours to set, on its row",
      ],
    );
    assert.deepEqual([...app.keys()].sort(), [
      "DMS_SETUP_TOKEN",
      "JWT_SECRET",
      "PUBLIC_BASE_URL",
    ]);
  });
});

describe("Variables page keeps what a service holds and what it generates", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("never replaces a value a service holds, and generates no setup token beside one", async () => {
    await online(cloud());
    const dashboard = await dashboardId();
    const kept: [string, string, string][] = [
      [APP, "JWT_SECRET", "kept-jwt-secret-of-the-owner"],
      [APP, "PUBLIC_BASE_URL", "https://api.acme.example"],
      [APP, "DMS_SETUP_TOKEN", "kept-setup-token-of-the-owner"],
      [dashboard, "DMS_SESSION_SECRET", "kept-session-secret-of-the-owner"],
    ];
    for (const [serviceId, key, value] of kept) {
      await postVariables("/variables", { serviceId, key, value });
    }

    const response = await postVariables(ACTION);
    const answer = answerSchema.parse(await response.json());

    assert.equal(response.status, 200);
    assert.deepEqual(
      kept.map(([serviceId, key]) => held(cloud(), serviceId).get(key)),
      kept.map(([, , value]) => value),
    );
    assert.equal(answer.setupToken, undefined);
    assert.deepEqual(
      answer.set
        .map(({ key }) => key)
        .filter((key) => kept.some(([, name]) => name === key)),
      [],
    );
    assert.equal(held(cloud(), dashboard).get("DMS_API_BASE_URL"), APP_ADDRESS);
  });
});

describe("Variables page sets a decided value once", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("has nothing left to set once it ran, and says so instead of generating again", async () => {
    await online(cloud());
    await postVariables(ACTION);
    const before = cloud().variables;

    const again = await postVariables(ACTION);
    const text = await again.clone().text();
    const dialog = await readRoute(DIALOG, dialogSchema);
    const banner = await readBanner("/status");

    assert.deepEqual(await refusalOf(again), [
      409,
      "AntelopeJS Cloud has nothing left to set on this environment: every value it can decide is set.",
    ]);
    assert.equal(/setupToken/.test(text), false);
    assert.deepEqual(cloud().variables, before);
    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["Nothing to set on production", true],
    );
    assert.deepEqual(
      [banner?.title, banner?.actions?.map(({ label }) => label) ?? []],
      ["3 variables have no value on production", []],
    );
  });

  it("leaves the shared secret to the person when one of the two services holds it", async () => {
    await online(cloud());
    const dashboard = await dashboardId();
    await postVariables("/variables", {
      serviceId: dashboard,
      key: "DMS_BOOTSTRAP_SECRET",
      value: "bootstrap-secret-of-the-owner",
    });

    const dialog = await readRoute(DIALOG, dialogSchema);
    const response = await postVariables(ACTION);

    assert.equal(response.status, 200);
    assert.deepEqual(
      dialog.impact
        .map(({ label }) => label)
        .filter((label) => label.startsWith("api · BOOTSTRAP_SECRET")),
      [
        "api · BOOTSTRAP_SECRET: the app and the dashboard share this secret and one of them holds it: set the same value on the other, or remove it there to have both generated",
      ],
    );
    assert.equal(held(cloud(), APP).has("BOOTSTRAP_SECRET"), false);
    assert.equal(
      held(cloud(), dashboard).get("DMS_BOOTSTRAP_SECRET"),
      "bootstrap-secret-of-the-owner",
    );
  });

  it("takes the shared secret back from the app when AntelopeJS Cloud refuses it on the dashboard, generates no setup token, and has open pages read what it did set", async () => {
    await online(cloud());
    const dashboard = await dashboardId();
    await patchVariables(cloud(), { refusedKey: "DMS_BOOTSTRAP_SECRET" });
    let announcements = 0;
    const unsubscribe = SubscribeMessage(CONNECTION_TOPIC, () => {
      announcements += 1;
    });

    const refused = await postVariables(ACTION);
    await eventually(async () => announcements, Boolean);
    unsubscribe();
    const text = await refused.clone().text();
    const app = held(cloud(), APP);
    await patchVariables(cloud(), { refusedKey: null });
    const retried = await postVariables(ACTION);

    assert.deepEqual(await refusalOf(refused), [
      422,
      "AntelopeJS Cloud refused this change to the variable.",
    ]);
    assert.equal(/setupToken/.test(text), false);
    assert.deepEqual(
      [app.has("BOOTSTRAP_SECRET"), app.has("DMS_SETUP_TOKEN")],
      [false, false],
    );
    assert.equal(app.get("PUBLIC_BASE_URL"), APP_ADDRESS);
    assert.equal(announcements, 1);
    assert.equal(retried.status, 200);
    assert.equal(
      held(cloud(), APP).get("BOOTSTRAP_SECRET"),
      held(cloud(), dashboard).get("DMS_BOOTSTRAP_SECRET"),
    );
    assert.match(held(cloud(), APP).get("BOOTSTRAP_SECRET") ?? "", GENERATED);
  });
});

describe("Variables page keeps generated secrets to AntelopeJS Cloud", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("answers the setup token once and no other generated value, prints none, and stores none", async () => {
    const { result, lines } = await capturingOutput(async () => {
      await online(cloud());
      const dashboard = await dashboardId();
      const storeBefore = JSON.stringify(await moduleDocuments());
      const action = await (await postVariables(ACTION)).text();
      const storeAfter = JSON.stringify(await moduleDocuments());
      await patchVariables(cloud(), { revealSecrets: true });
      const again = await (await postVariables(ACTION)).text();
      return {
        answers: [action, again, ...(await pageAnswers())],
        generated: secrets(cloud(), [APP, dashboard]),
        token: held(cloud(), APP).get("DMS_SETUP_TOKEN") ?? "",
        storeBefore,
        storeAfter,
        stored: JSON.stringify(await storedDocuments()),
      };
    });
    const { answers, generated, token } = result;
    const others = generated.filter((value) => value !== token);

    assert.equal(generated.length, 7);
    assert.match(token, GENERATED);
    assert.deepEqual(
      answers.map((answer) => answer.includes(token)),
      [true, ...answers.slice(1).map(() => false)],
    );
    assert.deepEqual(
      answers.filter((answer) =>
        others.some((value) => answer.includes(value)),
      ),
      [],
    );
    assert.deepEqual(
      lines.filter((line) => generated.some((value) => line.includes(value))),
      [],
    );
    assert.equal(result.storeAfter, result.storeBefore);
    assert.deepEqual(
      generated.filter((value) => result.stored.includes(value)),
      [],
    );
  });
});

describe("Variables page refuses what it cannot decide", () => {
  onlyOnMongo();
  const cloud = withMockCloud();
  withDmsProject();

  it("refuses an environment the project lacks, and words it in the dialog", async () => {
    await online(cloud());
    const written = cloud().variables;

    const refused = await postVariables("/decided?environment=env-gone");
    const dialog = await readRoute(
      "/decided-dialog?environment=env-gone",
      dialogSchema,
    );

    assert.deepEqual(await refusalOf(refused), [
      422,
      "AntelopeJS Cloud has no such environment in this project.",
    ]);
    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["AntelopeJS Cloud has no such environment in this project", true],
    );
    assert.deepEqual(cloud().variables, written);
  });

  it("refuses an anonymous caller and a member, and asks nothing of the cloud", async () => {
    await online(cloud());
    const before = cloud().requests.length;
    const member = await memberToken();

    const statuses = [
      (await callApi(variablesPath(DIALOG))).status,
      (await callApi(variablesPath(DIALOG), member)).status,
      (await callApi(variablesPath(ACTION), undefined, {})).status,
      (await callApi(variablesPath(ACTION), member, {})).status,
    ];

    assert.deepEqual(statuses, [401, 403, 401, 403]);
    assert.equal(cloud().requests.length, before);
  });
});
