import assert from "node:assert/strict";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import {
  type RealtimeMessage,
  SubscribeMessage,
  type UnsubscribeMessage,
} from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { CONNECTION_TOPIC } from "../../connection/announce";
import { callApi, ownerToken } from "../helpers/api";
import {
  connectionPath,
  LAYOUT_PATH,
  postRoute,
  READ_ROUTES,
  readBanner,
  readItems,
  readParsed,
  readState,
  withMockCloud,
} from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { withManagedConnection } from "../helpers/managed";
import { moduleDocuments, storedDocuments } from "../helpers/mongo";
import { postTo, readRoute, routePath } from "../helpers/pages";
import {
  apiModule,
  PROJECT_MODULES,
  writeProjectConfig,
} from "../helpers/project";
import {
  newGitHubRepository,
  newRepository,
  originBranch,
  type PipelineCommits,
  pushPipeline,
  type TestRepository,
} from "../helpers/repository";
import { heldBy, postVariables } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";
import {
  MOCK_MANAGED_PROJECT_ID as PROJECT,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";

const API_PORT = 5010;
const MANAGED_BY_CLOUD = "Managed by AntelopeJS Cloud";
const WORKSPACE_REQUESTS = new Set([
  "GET /api/cloud/projects/",
  "POST /api/cloud/projects/",
  "GET /api/cloud/onboarding/",
]);
const SETUP_READ_ROUTES = [
  "/pagelayout",
  "/steps",
  "/step",
  "/state",
  "/plan",
  "/remote",
  "/repository",
  "/new-project-dialog",
  "/existing-project-dialog",
  "/stages-dialog",
] as const;
const SIGN_IN_ACTIONS = [
  ["/connect", {}],
  ["/cancel", {}],
  ["/project", { projectId: PROJECT }],
  ["/disconnect", {}],
  ["/sign-out", {}],
] as const;

const refusalSchema = z.object({ error: z.string(), message: z.string() });
const dialogSchema = z.object({
  title: z.string(),
  blocked: z.boolean().optional(),
});
const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      detail: z.string().optional(),
    }),
  ),
});
const bannerSchema = z.object({ title: z.string() }).nullable();
const warningSchema = z
  .object({ title: z.string(), actions: z.array(z.unknown()).optional() })
  .nullable();
const planSchema = z.object({
  items: z.array(z.object({ id: z.string(), value: z.string() })),
});
const checklistSchema = z.object({
  checklist: z.array(z.object({ step: z.string(), outcome: z.string() })),
});

function workspaceRequests(mock: MockCloud): string[] {
  return mock.requests.filter((request) => WORKSPACE_REQUESTS.has(request));
}

async function refusal(
  response: Response,
): Promise<[number, string, string | undefined]> {
  const { error, message } = refusalSchema.parse(await response.json());
  return [response.status, error, englishText(message)];
}

async function answersOf(paths: readonly string[]): Promise<string[]> {
  const token = await ownerToken();
  return Promise.all(
    paths.map(async (path) => {
      const response = await callApi(path, token);
      assert.equal(response.status, 200, `GET ${path}`);
      return response.text();
    }),
  );
}

async function setupSteps(): Promise<[string, string][]> {
  const { items } = await readRoute("setup", "/steps", itemsSchema);
  return items.map(({ value, detail }) => [value, detail ?? ""]);
}

describe("Connection page of a DMS in an AntelopeJS Cloud development environment", () => {
  const cloud = withMockCloud();
  withManagedConnection();

  it("reads connected and managed from the project alone, so it never lists the workspace's projects the token is refused on", async () => {
    const state = await readState();
    const banner = await readBanner();
    const account = await readItems("/account");
    const workspace = await readItems("/workspace");
    const dangerZone = [
      await readBanner("/disconnect-banner"),
      await readBanner("/sign-out-banner"),
    ];
    const dialog = await readParsed("/project-dialog", dialogSchema);

    assert.deepEqual(state, { connected: true });
    assert.equal(banner, null);
    assert.deepEqual(
      account.map(({ label, value }) => [label, value]),
      [
        ["Account", MANAGED_BY_CLOUD],
        ["Credentials", MANAGED_BY_CLOUD],
      ],
    );
    assert.deepEqual(
      workspace.map(({ label, value }) => [label, value]),
      [
        ["Project", "acme-shop"],
        ["Region", "eu-central"],
      ],
    );
    assert.deepEqual(dangerZone, [null, null]);
    assert.deepEqual(dialog, { title: MANAGED_BY_CLOUD, blocked: true });
    assert.deepEqual(workspaceRequests(cloud()), []);
  });

  it("refuses connect, cancel, choose project, disconnect and sign out as managed_connection, and starts no device sign-in", async () => {
    const refusals = [];
    for (const [route, body] of SIGN_IN_ACTIONS) {
      refusals.push(await refusal(await postRoute(route, body)));
    }

    assert.deepEqual(
      refusals,
      SIGN_IN_ACTIONS.map(() => [
        409,
        "managed_connection",
        "AntelopeJS Cloud manages this connection: it is set by the development environment, so it cannot be changed here.",
      ]),
    );
    assert.deepEqual(cloud().deviceCodes, []);
    assert.deepEqual(await readState(), { connected: true });
  });

  it("answers a revoked token as connected with a warning and no way to sign in, and never as an unreachable cloud", async () => {
    cloud().revokeTokens();

    const banner = await readParsed("/banner", warningSchema);
    const state = await readState();
    const workspace = await readItems("/workspace");

    assert.deepEqual(state, { connected: true });
    assert.deepEqual(
      [banner?.title, banner?.actions ?? []],
      ["AntelopeJS Cloud no longer accepts this environment's token", []],
    );
    assert.deepEqual(
      workspace.map(({ label, detail }) => [label, detail]),
      [["Project", "AntelopeJS Cloud refused this environment's token"]],
    );
  });
});

describe("First-run setup of a DMS in an AntelopeJS Cloud development environment", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  beforeEach(newGitHubRepository);

  it("opens at Plan with the managed project and the origin repository done, and asks the workspace nothing", async () => {
    const steps = await setupSteps();
    const banner = await readRoute("setup", "/step", bannerSchema);
    const dialogs = await answersOf([
      routePath("setup", "/new-project-dialog"),
      routePath("setup", "/existing-project-dialog"),
    ]);

    assert.deepEqual(
      steps.map(([value]) => value),
      ["Done", "Done", "Done", "Now", "Waiting", "Waiting"],
    );
    assert.deepEqual(steps[0], ["Done", MANAGED_BY_CLOUD]);
    assert.deepEqual(steps[1], ["Done", "acme-shop · eu-central"]);
    assert.equal(banner?.title, "Review the plan, then apply it");
    assert.ok(dialogs.every((dialog) => dialog.includes(MANAGED_BY_CLOUD)));
    assert.deepEqual(workspaceRequests(cloud()), []);
  });

  it("applies the plan to the managed project: fills Production, adds the stage that copies it, creates no project", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    cloud().setEnvironments(PROJECT, [
      { id: "env-production", name: "production", services: ["app"] },
    ]);
    await postTo("setup", "/plan/stages", { preview: false, staging: true });

    const { items: plan } = await readRoute("setup", "/plan", planSchema);
    const applied = await postTo("setup", "/apply");
    const { checklist } = checklistSchema.parse(await applied.json());
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      plan.find(({ id }) => id === "address")?.value,
      `Public on port ${API_PORT}`,
    );
    assert.equal(applied.status, 200);
    assert.deepEqual(
      checklist.map(({ step, outcome }) => [step, outcome]),
      [
        ["project", "existing"],
        ["repository", "linked"],
        ["app", "existing"],
        ["address", "opened"],
        ["resources", "created"],
        ["connection", "existing"],
        ["variables", "existing"],
        ["environment", "existing"],
        ["environment", "created"],
        ["app", "existing"],
        ["address", "existing"],
        ["resources", "existing"],
        ["connection", "existing"],
        ["variables", "existing"],
      ],
    );
    assert.deepEqual(
      cloud()
        .environmentsOf(PROJECT)
        .map(({ name }) => name),
      ["production", "staging"],
    );
    assert.equal(done?.title, "acme-shop is ready on AntelopeJS Cloud");
    assert.deepEqual(workspaceRequests(cloud()), []);
    assert.deepEqual(await readState(), { connected: true });
  });

  it("stores no connection and sends the token to no answer, whatever the page asked for", async () => {
    await postTo("setup", "/plan/stages", { preview: true, staging: false });
    const applied = await postTo("setup", "/apply");

    const answers = await answersOf([
      LAYOUT_PATH,
      ...READ_ROUTES.map(connectionPath),
      ...SETUP_READ_ROUTES.map((route) => routePath("setup", route)),
    ]);
    const stored = await moduleDocuments();

    assert.equal(applied.status, 200);
    assert.deepEqual(
      answers.filter((answer) => answer.includes(MOCK_MANAGED_TOKEN)),
      [],
    );
    assert.deepEqual(
      stored.filter((document) => "state" in document || "token" in document),
      [],
    );
    assert.equal(
      JSON.stringify(await storedDocuments()).includes(MOCK_MANAGED_TOKEN),
      false,
    );
  });
});

const PRODUCTION_BRANCH = "env/production";

describe("Publishing of a DMS in an AntelopeJS Cloud development environment", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  let repository: TestRepository;
  let commits: PipelineCommits;

  beforeEach(async () => {
    repository = await newRepository();
    commits = await pushPipeline(repository.path);
    cloud().setEnvironments(PROJECT, [
      {
        id: "env-staging",
        name: "staging",
        branch: "env/staging",
        serving: { number: 5, commit: commits.staging },
      },
      {
        id: "env-production",
        name: "production",
        branch: PRODUCTION_BRANCH,
        isProtected: true,
        serving: { number: 2, commit: commits.production },
        services: ["web", "worker"],
      },
    ]);
  });

  it("promotes with the token the options hold, as no stored sign-in exists to promote with", async () => {
    const promote = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(promote.status, 202);
    assert.equal(
      await originBranch(repository.path, PRODUCTION_BRANCH),
      commits.staging,
    );
    assert.deepEqual(workspaceRequests(cloud()), []);
  });
});

const STRIPE_VALUE = "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value";

describe("Variables of a DMS in an AntelopeJS Cloud development environment", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  let announcements: RealtimeMessage[];
  let unsubscribe: UnsubscribeMessage;

  beforeEach(() => {
    announcements = [];
    unsubscribe = SubscribeMessage(CONNECTION_TOPIC, (message) => {
      if (message.tenantId === DEFAULT_TENANT_ID) announcements.push(message);
    });
  });

  afterEach(() => {
    unsubscribe();
  });

  it("sets a variable of the project with the token the options hold", async () => {
    const saved = await postVariables(STRIPE_VALUE, {
      value: "sk_live_replaced",
    });

    assert.equal(saved.status, 200);
    assert.deepEqual(
      heldBy(cloud(), "svc-production-web", "STRIPE_SECRET_KEY"),
      {
        kind: "manual",
        serviceId: "svc-production-web",
        key: "STRIPE_SECRET_KEY",
        secret: true,
        value: "sk_live_replaced",
      },
    );
  });

  it("refuses a request the cloud forbids the token as cloud_forbidden, keeps the connection and announces no revocation", async () => {
    cloud().limitManagedToken("prj-another-project");

    const refused = await postVariables(STRIPE_VALUE, {
      value: "sk_live_replaced",
    });
    const banner = await readParsed("/banner", warningSchema);

    assert.deepEqual(await refusal(refused), [
      409,
      "cloud_forbidden",
      "Your AntelopeJS Cloud access does not allow this.",
    ]);
    assert.deepEqual(await readState(), { connected: true });
    assert.deepEqual(
      [banner?.title, banner?.actions ?? []],
      ["AntelopeJS Cloud does not allow this token here", []],
    );
    assert.deepEqual(announcements, []);
  });
});
