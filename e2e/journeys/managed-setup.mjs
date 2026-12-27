import { expect } from "@playwright/test";
import { MONGODB } from "../catalog.mjs";
import { heldByService } from "../held.mjs";
import { openPage, PROJECT, TALL_VIEWPORT } from "../pipeline.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import {
  asStarter,
  STARTER_DASHBOARD_DOCKERFILE,
  STARTER_NEEDS,
} from "../starter.mjs";
import {
  dashboardUrl,
  managedMock,
  mock,
  mockRequests,
  ownerTab,
  repository,
  signIn,
  step,
  valueOf,
  withBackendEnvironment,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Ctx} Ctx
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("../support.mjs").Page} Page
 */

const MOUNT_PATH = "/data/files";
const DEVELOPMENT_ID = "env-development";
const PRODUCTION_ID = "env-production";
const SETUP = "/modules/antelope-cloud/setup";
const READY = "acme-shop is ready on AntelopeJS Cloud";
const UNFINISHED = "Applied, but not everything is in place";
const VOLUME_LIMIT = "cloud.errors.limits.volumes_per_workspace";

/**
 * The project Cloud makes for a DMS, as `POST /__mock/environments` takes it:
 * Development holds the app, built from `dev.Dockerfile` over a volume, and
 * its MongoDB; Production is protected and empty.
 */
const MANAGED_ENVIRONMENTS = {
  projectId: PROJECT,
  environments: [
    {
      id: DEVELOPMENT_ID,
      name: "development",
      branch: null,
      services: [
        {
          name: "app",
          dockerfilePath: "dev.Dockerfile",
          volume: { name: "workspace", mountPath: "/workspace", sizeGb: 1 },
        },
        { name: "mongodb", managed: true },
      ],
    },
    {
      id: PRODUCTION_ID,
      name: "production",
      branch: "env/production",
      isProtected: true,
      services: [],
    },
  ],
};

/** The MongoDB Cloud gave the development environment, which publishes `MONGO_URL`. */
const DEVELOPMENT_DATABASE = {
  serviceId: `svc-${DEVELOPMENT_ID}-mongodb`,
  name: "mongodb",
  appName: "mongodb-development",
  engine: "mongodb",
  mode: "single",
  label: "MongoDB",
  version: "8.0",
  volumeGb: 5,
  instances: 1,
  backups: true,
  connectionVariable: "MONGO_URL",
  monthlyCost: null,
  module: "@antelopejs/mongodb",
};

/** What the plan puts in Production, by the label of its row. */
const PRODUCTION_PLAN = {
  "Production · App": "To create",
  "Production · Dashboard": "To create",
  "Production · MongoDB 8.0": "To create",
  "Production · app · MONGODB_URL": "Follows its database",
  "Production · app · API_PUBLIC_BASE_URL": "Public address",
  "Production · app · AUTH_JWT_SECRET": "Generated secret",
  "Production · app · FILE_STORAGE_PATH": "Folder on the volume",
  "Production · dashboard · DMS_API_BASE_URL": "Public address",
  "Production · dashboard · DMS_SESSION_SECRET": "Generated secret",
};

const SETUP_STEPS = [
  "1 · Connect",
  "2 · Project",
  "3 · Repository",
  "4 · Plan",
  "5 · Apply",
  "6 · Done",
];

/**
 * Gives the mock the project Cloud makes for a DMS, and the project's
 * repository its dashboard Dockerfile.
 *
 * @returns {Promise<void>}
 */
async function seedManagedProject() {
  const repo = await repository();
  const { path } = await repo.newGitHubRepository(E2E_PROJECT);
  await repo.writeFiles(path, {
    "frontend.Dockerfile": STARTER_DASHBOARD_DOCKERFILE,
  });
  await mock("reset");
  await mock("catalog", {
    entries: [{ ...MONGODB, connectionVariable: "MONGO_URL" }],
  });
  await mock("environments", MANAGED_ENVIRONMENTS);
  await mock("resources", {
    environmentId: DEVELOPMENT_ID,
    resources: [DEVELOPMENT_DATABASE],
  });
}

/**
 * Opens the plan from the Overview and expects Production's rows, and none of
 * Development's or of this module's.
 *
 * @param {import("../support.mjs").Tab} tab The owner's tab
 * @returns {Promise<void>}
 */
async function expectProductionPlan(tab) {
  const { page } = tab;
  await signIn(tab);
  await page.getByRole("link", { name: "Open first-run setup" }).click();
  await expect(page.getByText("Review the plan, then apply it")).toBeVisible();
  for (const [label, value] of Object.entries(PRODUCTION_PLAN)) {
    await expect(valueOf(page, label)).toContainText(value);
  }
  await expect(page.getByText(/ANTELOPE_CLOUD_/)).toHaveCount(0);
  await expect(page.getByText(/^Development ·/)).toHaveCount(0);
}

/**
 * Applies the plan from the button of First-run setup's banner named `label`,
 * and lands on the Overview.
 *
 * @param {Page} page The owner's page
 * @param {string} label The banner's button
 * @returns {Promise<void>}
 */
async function applyFrom(page, label) {
  await page.getByRole("button", { name: label }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Apply plan" })
    .click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
}

/**
 * Expects every step of First-run setup to read Done, and the project ready.
 *
 * @param {Ctx} ctx The journey's context
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function expectReady(ctx, page) {
  await page.goto(dashboardUrl(ctx, SETUP));
  for (const label of SETUP_STEPS) {
    await expect(valueOf(page, label)).toContainText(/Done|Applied|ready/);
  }
  await expect(valueOf(page, "6 · Done")).toContainText(READY);
  await expect(
    page.locator('[data-slot="title"]', { hasText: READY }),
  ).toBeVisible();
}

/**
 * Runs `body` on the backend of a development environment whose managed
 * project the mock holds, with the run's playground read as the starter.
 *
 * @param {Ctx} ctx The journey's context
 * @param {(tab: import("../support.mjs").Tab) => Promise<void>} body The journey's steps
 * @returns {Promise<void>}
 */
async function onManagedProject(ctx, body) {
  const tab = await ownerTab(ctx);
  await tab.page.setViewportSize(TALL_VIEWPORT);
  const { MOCK_MANAGED_PROJECT_ID, MOCK_MANAGED_TOKEN } = await managedMock();
  await seedManagedProject();
  await withBackendEnvironment(
    ctx,
    {
      ANTELOPE_CLOUD_TOKEN: MOCK_MANAGED_TOKEN,
      ANTELOPE_CLOUD_PROJECT_ID: MOCK_MANAGED_PROJECT_ID,
    },
    () => asStarter(ctx, () => body(tab), { managed: true }),
  );
}

/**
 * Applies the plan and expects the services and the database created in
 * Production, and no write to Development.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function applyPlan(page) {
  await applyFrom(page, "Apply plan");
  const requests = await mockRequests();
  const production = `/projects/${PROJECT}/environments/${PRODUCTION_ID}/`;
  expect(
    requests.filter(
      (request) =>
        request.startsWith("POST ") &&
        request.includes(production) &&
        (request.endsWith("/services") ||
          request.endsWith("/resource-plan/apply")),
    ),
  ).toHaveLength(3);
  expect(
    requests.filter(
      (request) =>
        !request.startsWith("GET ") && request.includes(DEVELOPMENT_ID),
    ),
  ).toEqual([]);
}

/**
 * Expects the Variables of Production to hold what its app and dashboard
 * start on, and no variable of this module.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function expectProductionVariables(page) {
  await openPage(page, "Variables");
  await page.getByRole("link", { name: /^production/ }).click();
  await expect(page.getByText(/ANTELOPE_CLOUD_/)).toHaveCount(0);
  const held = await heldByService(PRODUCTION_ID);
  for (const keys of [held.app.keys(), held.dashboard.keys()]) {
    expect(
      [...keys].filter((key) => key.startsWith("ANTELOPE_CLOUD_")),
    ).toEqual([]);
  }
  expect(STARTER_NEEDS.app.filter((key) => !held.app.has(key))).toEqual([]);
  expect(
    STARTER_NEEDS.dashboard.filter((key) => !held.dashboard.has(key)),
  ).toEqual([]);
  expect(held.app.get("FILE_STORAGE_PATH")).toBe(MOUNT_PATH);
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "managed-empty-production",
    title:
      "the owner fills the empty Production of a project Cloud made for a DMS, and nothing reads ready before Cloud holds it",
    entryPoint: SETUP,
    async run(ctx) {
      await onManagedProject(ctx, async (tab) => {
        const { page } = tab;
        await step(
          ctx,
          "the plan lists the app, the dashboard, the database and the variables Production lacks, and nothing of Development or of this module",
          () => expectProductionPlan(tab),
        );
        await step(
          ctx,
          "applying the plan creates all of it in Production and writes nothing to Development",
          () => applyPlan(page),
        );
        await step(
          ctx,
          "First-run setup reads every step Done, and ready, only now that Cloud holds it all",
          () => expectReady(ctx, page),
        );
        await step(
          ctx,
          "Resources shows the MongoDB of Production running",
          async () => {
            await openPage(page, "Resources");
            await page.getByRole("link", { name: /^production/ }).click();
            await expect(
              page.getByRole("link", { name: /MongoDB/ }),
            ).toContainText("Running");
          },
        );
        await step(
          ctx,
          "Variables lists no ANTELOPE_CLOUD_* for Production, and Production holds what its app and dashboard start on",
          () => expectProductionVariables(page),
        );
      });
    },
  },
  {
    id: "managed-refused-volume",
    title:
      "the owner applies the plan while Cloud refuses Production's volume at the workspace's ceiling, then applies again once one is free",
    entryPoint: SETUP,
    async run(ctx) {
      await onManagedProject(ctx, async (tab) => {
        const { page } = tab;
        await step(
          ctx,
          "applying the plan while Cloud refuses the volume names the ceiling, and First-run setup does not read ready",
          async () => {
            await mock("volumes/refuse", { code: VOLUME_LIMIT });
            await expectProductionPlan(tab);
            await applyFrom(page, "Apply plan");
            await page.goto(dashboardUrl(ctx, SETUP));
            await expect(
              page.locator('[data-slot="title"]', { hasText: UNFINISHED }),
            ).toBeVisible();
            await expect(
              page.getByText(
                /workspace holds as many volumes as its plan allows/,
              ),
            ).toBeVisible();
            await expect(valueOf(page, "6 · Done")).not.toContainText(READY);
            await expect(
              valueOf(page, "Production · App volume"),
            ).toContainText("To attach");
            await expect(
              valueOf(page, "Production · app · FILE_STORAGE_PATH"),
            ).toContainText("Folder on the volume");
          },
        );
        await step(
          ctx,
          "applying again once the workspace has room attaches the volume, points the app's files at it and reads ready",
          async () => {
            await mock("volumes/refuse", { code: null });
            await applyFrom(page, "Apply again");
            await expectReady(ctx, page);
            const held = await heldByService(PRODUCTION_ID);
            expect(held.app.get("FILE_STORAGE_PATH")).toBe(MOUNT_PATH);
          },
        );
      });
    },
  },
];
