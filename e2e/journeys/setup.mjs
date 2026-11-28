import { expect } from "@playwright/test";
import { z } from "zod";
import { MONGODB } from "../catalog.mjs";
import { environmentRow, openPage, TALL_VIEWPORT } from "../pipeline.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import {
  asStarter,
  STARTER_DASHBOARD_DOCKERFILE,
  STARTER_NEEDS,
} from "../starter.mjs";
import {
  mock,
  mockRequests,
  mockState,
  ownerTab,
  repository,
  signIn,
  step,
  valueOf,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("../support.mjs").Page} Page
 */

const MOUNT_PATH = "/data/files";

const heldSchema = z.object({
  variables: z.array(
    z.object({
      kind: z.string(),
      serviceId: z.string(),
      key: z.string(),
      value: z.string().optional(),
    }),
  ),
});

const volumesSchema = z.object({
  volumes: z.array(z.object({ serviceId: z.string(), mountPath: z.string() })),
});

/**
 * What the services of the mock hold, by service name: each variable's
 * name, and its value.
 *
 * @returns {Promise<Record<"app" | "dashboard", Map<string, string>>>}
 */
async function heldByService() {
  const { variables } = heldSchema.parse(await mockState("variables"));
  /** @param {string} name */
  const of = (name) =>
    new Map(
      variables.flatMap(({ serviceId, key, value }) =>
        serviceId.endsWith(`-${name}`) ? [[key, value ?? ""]] : [],
      ),
    );
  return { app: of("app"), dashboard: of("dashboard") };
}

/**
 * Plans a new project in the first-run setup, from Connect to the plan.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function planAcmeBlog(page) {
  await page.getByRole("link", { name: "Start the first-run setup" }).click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await mock("device", { decision: "approve" });
  await page.getByRole("button", { name: "Create a project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Project name" }).fill("acme-blog");
  await dialog.getByRole("button", { name: "Plan this project" }).click();
  await expect(page.getByText("Review the plan, then apply it")).toBeVisible();
}

/**
 * Creates the MongoDB Resources plans on production, and expects the app's
 * `MONGODB_URL` to follow what it publishes.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function createMongoDb(page) {
  await openPage(page, "Resources");
  await page.getByRole("link", { name: /^production/ }).click();
  await page.getByRole("button", { name: "Review plan" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create on production" })
    .click();
  await expect(page.getByRole("link", { name: /MongoDB/ })).toContainText(
    "Running",
  );
  const { variables } = heldSchema.parse(await mockState("variables"));
  expect(
    variables.some(
      ({ kind, serviceId, key }) =>
        kind === "wired" && serviceId.endsWith("-app") && key === "MONGODB_URL",
    ),
  ).toBe(true);
}

/**
 * Runs the Variables action on production after reading, in its dialog, the
 * values it shares and the folder it points the app's files at.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function setDecidedValues(page) {
  await openPage(page, "Variables");
  await page.getByRole("link", { name: /^production · \d+ missing$/ }).click();
  await page
    .getByRole("button", { name: /^Set \d+ values on production$/ })
    .click();
  const dialog = page.getByRole("dialog");
  for (const line of [
    "app · DMS_HTML_RENDER_SECRET: a secret generated now, the same on app and dashboard",
    "dashboard · DMS_HTML_RENDER_SECRET: a secret generated now, the same on app and dashboard",
    "app · AUTH_JWT_SECRET: a secret generated now",
    `app · FILE_STORAGE_PATH: ${MOUNT_PATH}`,
  ]) {
    await expect(dialog.getByText(line, { exact: true })).toBeVisible();
  }
  await dialog.getByRole("button", { name: "Set on production" }).click();
  await expect(
    page.getByText(/^Values set\. The setup token is in your clipboard/),
  ).toBeVisible();
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "first-run-setup",
    title: "the owner puts a new project online through the first-run setup",
    entryPoint: "/modules/antelope-cloud/setup",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);

      await (await repository()).newGitHubRepository(E2E_PROJECT);
      await mock("reset");

      await step(
        ctx,
        "the Overview's call to action opens the setup, which starts at Connect",
        async () => {
          await signIn(tab);
          await page
            .getByRole("link", { name: "Start the first-run setup" })
            .click();
          await expect(
            page.getByRole("heading", { name: "First-run setup", level: 1 }),
          ).toBeVisible();
          await expect(
            page.getByText("Not connected to AntelopeJS Cloud"),
          ).toBeVisible();
          await expect(valueOf(page, "1 · Connect")).toContainText("Now");
        },
      );

      await step(
        ctx,
        "Connect shows the code, and its approval moves to Project",
        async () => {
          await page.getByRole("button", { name: "Connect" }).click();
          await expect(page.getByText("MOCK-CODE")).toBeVisible();
          await mock("device", { decision: "approve" });
          await expect(
            page.getByText("Choose the project", { exact: true }),
          ).toBeVisible();
          await expect(valueOf(page, "1 · Connect")).toContainText("Done");
        },
      );

      await step(
        ctx,
        "the owner plans a new project, which AntelopeJS Cloud does not have yet",
        async () => {
          await page.getByRole("button", { name: "Create a project" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Create a project")).toBeVisible();
          await dialog
            .getByRole("textbox", { name: "Project name" })
            .fill("acme-blog");
          await dialog
            .getByRole("button", { name: "Plan this project" })
            .click();
          await expect(
            page.getByText("Review the plan, then apply it"),
          ).toBeVisible();
          await expect(valueOf(page, "Project")).toContainText("acme-blog");
          expect(JSON.stringify(await mockRequests())).not.toContain(
            "POST /api/cloud/projects/",
          );
        },
      );

      await step(ctx, "the owner adds Staging to the plan", async () => {
        await page.getByRole("button", { name: "Choose environments" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByText("Staging · env/staging").click();
        await dialog.getByRole("button", { name: "Save environments" }).click();
        await expect(valueOf(page, "Staging")).toContainText("env/staging");
      });

      await step(
        ctx,
        "applying the plan puts the project online and lands on the Overview",
        async () => {
          await page.getByRole("button", { name: "Apply plan" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Apply the plan?")).toBeVisible();
          await dialog.getByRole("button", { name: "Apply plan" }).click();
          await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
          await expect(
            page.getByRole("heading", { name: "Overview", level: 1 }),
          ).toBeVisible();
          await expect(valueOf(page, "Project")).toContainText("acme-blog");
        },
      );

      await step(
        ctx,
        "the Environments page lists Production and Staging",
        async () => {
          await openPage(page, "Environments");
          await expect(environmentRow(page, "env/staging")).toBeVisible();
          await expect(environmentRow(page, "env/production")).toContainText(
            "Production",
          );
        },
      );
    },
  },
  {
    id: "starter-in-production",
    title:
      "the owner puts the DMS starter in production, and its API and dashboard lack nothing to start",
    entryPoint: "/modules/antelope-cloud/setup",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);

      const repo = await repository();
      const { path } = await repo.newGitHubRepository(E2E_PROJECT);
      await repo.writeFiles(path, {
        "frontend.Dockerfile": STARTER_DASHBOARD_DOCKERFILE,
      });
      await mock("reset");
      await mock("catalog", { entries: [MONGODB] });

      await asStarter(ctx, async () => {
        await step(
          ctx,
          "the plan gives the app its address, a volume for its files, and the dashboard",
          async () => {
            await signIn(tab);
            await planAcmeBlog(page);
            await expect(valueOf(page, "Address")).toContainText(
              "Public on port 5010",
            );
            await expect(valueOf(page, "Dashboard")).toContainText(
              "Public on port 3001",
            );
            await expect(valueOf(page, "Storage")).toContainText(
              `Volume at ${MOUNT_PATH}`,
            );
          },
        );

        await step(
          ctx,
          "applying the plan attaches the volume to the app of Production",
          async () => {
            await page.getByRole("button", { name: "Apply plan" }).click();
            await page
              .getByRole("dialog")
              .getByRole("button", { name: "Apply plan" })
              .click();
            await expect(page).toHaveURL(
              /\/modules\/antelope-cloud\/overview$/u,
            );
            const { volumes } = volumesSchema.parse(await mockState("volumes"));
            expect(
              volumes.map(({ serviceId, mountPath }) => [
                serviceId.endsWith("-app"),
                mountPath,
              ]),
            ).toEqual([[true, MOUNT_PATH]]);
          },
        );

        await step(
          ctx,
          "Resources creates the MongoDB, and the app's MONGODB_URL follows it",
          async () => {
            await createMongoDb(page);
          },
        );

        await step(
          ctx,
          "Variables shares the htmlRender and bootstrap secrets between the app and the dashboard, and points FILE_STORAGE_PATH at the volume",
          async () => {
            await setDecidedValues(page);
          },
        );

        await step(
          ctx,
          "the API and the dashboard hold every variable their production start needs",
          async () => {
            const held = await heldByService();
            expect(
              STARTER_NEEDS.app.filter((key) => !held.app.has(key)),
            ).toEqual([]);
            expect(
              STARTER_NEEDS.dashboard.filter((key) => !held.dashboard.has(key)),
            ).toEqual([]);
            expect(held.app.get("FILE_STORAGE_PATH")).toBe(MOUNT_PATH);
            await expect(
              page.getByRole("link", { name: "production", exact: true }),
            ).toBeVisible();
          },
        );
      });
    },
  },
];
