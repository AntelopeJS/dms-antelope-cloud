import { expect } from "@playwright/test";
import { REDIS } from "../catalog.mjs";
import { firstLogLines, PRODUCTION_WEB } from "../logs.mjs";
import { PRODUCTION_COMMIT, PROJECT } from "../pipeline.mjs";
import {
  advance,
  deploy,
  LIVE_UPDATE,
  startConnectedWithAProject,
} from "../publish.mjs";
import {
  connectThroughApi,
  connectThroughDashboard,
  dashboardUrl,
  deploymentRow as row,
  load,
  mock,
  mockRequests,
  openDeployments,
  ownerTab,
  sidebarLink,
  signIn,
  step,
  valueOf,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 */

const PRODUCTION = "env-production";
const APP = `svc-${PRODUCTION}-web`;
const NO_PORT = "cloud.errors.builds.missing_port";

/** Production serving #2, with the app as its only service. */
const PRODUCTION_ONLY = {
  projectId: PROJECT,
  environments: [
    {
      id: PRODUCTION,
      name: "production",
      branch: "env/production",
      url: "https://production.acme-shop.example.test",
      isProtected: true,
      serving: { number: 2, commit: PRODUCTION_COMMIT },
      services: ["web"],
    },
  ],
};

/**
 * A commit made of one digit, so each deployment's commit tells which it is.
 *
 * @param {number} number The digit
 * @returns {string} The commit
 */
function commitOf(number) {
  return String(number).repeat(40);
}

/**
 * Rolls production back to #2 and expects the Rollback deployment live.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function rollBackToTheSecond(page) {
  await openDeployments(page);
  await row(page, "production", "#2").click();
  await expect(
    page.getByText("Roll production back to #2", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Roll back" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Roll production back to #2?")).toBeVisible();
  await dialog.getByRole("button", { name: "Roll back" }).click();
  await expect(
    page.getByText("This environment already runs this deployment."),
  ).toBeVisible();
  await openDeployments(page);
  await expect(row(page, "production", "#5")).toContainText("Live");
  await expect(row(page, "production", "#5")).toContainText("Rollback");
  await expect(row(page, "production", "#3")).toContainText("Superseded");
}

/**
 * Drops the log stream with an outage, prints a line meanwhile, and expects it replayed once on resume.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function dropThenReplay(page) {
  const lines = page.getByTestId("log-line");
  await mock("deployments/drop", { outage: true });
  await expect(page.getByText("Reconnecting…")).toBeVisible();
  await expect(page.getByText(/Missed lines will be replayed\./)).toBeVisible();
  await mock("deployments/log", {
    serviceId: PRODUCTION_WEB,
    level: "error",
    message: "Payment provider timed out",
  });
  await mock("deployments/restore");
  await expect(
    lines.filter({ hasText: "Payment provider timed out" }),
  ).toHaveCount(1, LIVE_UPDATE);
  await expect(lines).toHaveCount(4);
  await expect(page.getByText("Reconnecting…")).toBeHidden();
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "follow-rollback-and-logs",
    title:
      "the owner follows a deployment live, rolls production back and reads its logs",
    entryPoint:
      "/modules/antelope-cloud/deployments, /modules/antelope-cloud/logs",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const lines = page.getByTestId("log-line");

      await step(
        ctx,
        "reset the mock cloud and connect the project",
        async () => {
          await mock("reset");
          await signIn(tab);
          await connectThroughDashboard(page);
          await expect(valueOf(page, "Project")).toContainText("acme-shop");
        },
      );

      await step(
        ctx,
        "Deployments lists every deployment of the project",
        async () => {
          await openDeployments(page);
          await expect(row(page, "preview", "#5")).toContainText("Building");
          await expect(row(page, "production", "#4")).toContainText("Failed");
          await expect(row(page, "production", "#3")).toContainText("Live");
          await expect(row(page, "production", "#2")).toContainText(
            "Superseded",
          );
        },
      );

      await step(
        ctx,
        "a deployment in progress goes live without a reload",
        async () => {
          await row(page, "preview", "#5").click();
          await expect(valueOf(page, "Build image")).toHaveText("In progress");
          await advance("dep-preview-5", "checking");
          await expect(valueOf(page, "Health check")).toHaveText(
            "In progress",
            LIVE_UPDATE,
          );
          await advance("dep-preview-5", "succeeded");
          await expect(valueOf(page, "Live")).toHaveText("Done", LIVE_UPDATE);
          await expect(valueOf(page, "Status")).toHaveText("Live");
        },
      );

      await step(ctx, "production goes back to its previous deployment", () =>
        rollBackToTheSecond(page),
      );

      await step(ctx, "Logs streams the lines production prints", async () => {
        await load(
          page,
          () =>
            page.goto(
              dashboardUrl(
                ctx,
                "/modules/antelope-cloud/logs?environment=env-production",
              ),
            ),
          firstLogLines,
        );
        await expect(lines).toHaveCount(2);
        await mock("deployments/log", {
          serviceId: PRODUCTION_WEB,
          level: "info",
          message: "GET /checkout 200",
        });
        await expect(lines).toHaveCount(3);
        await expect(page.getByTestId("log-live")).toBeVisible();
      });

      await step(
        ctx,
        "a dropped stream says so, then replays the lines it missed once",
        () => dropThenReplay(page),
      );

      await step(
        ctx,
        "a search no line matches says so, and Clear filters brings the lines back",
        async () => {
          await page
            .getByRole("textbox", { name: "Search lines" })
            .fill("refund");
          await page
            .getByRole("group", { name: "Level" })
            .getByRole("button", { name: "Error" })
            .click();
          await expect(
            page.getByText('No lines match "refund" at Error.'),
          ).toBeVisible();
          await expect(lines).toHaveCount(0);
          await page.getByRole("button", { name: "Clear filters" }).click();
          await expect(lines).toHaveCount(4);
        },
      );
    },
  },
  {
    id: "whats-live",
    title: "Deployments opens with what each environment serves",
    entryPoint: "/modules/antelope-cloud/deployments",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await startConnectedWithAProject(tab);

      await step(
        ctx,
        "the What's live widget names what each environment serves",
        async () => {
          await sidebarLink(page, "Deployments").click();
          const widget = page.getByTestId("whats-live");
          await expect(widget).toContainText("What’s live");
          await expect(widget.getByTestId("whats-live-preview")).toContainText(
            "#4",
          );
          await expect(widget.getByTestId("whats-live-preview")).toContainText(
            "Building",
          );
          await expect(
            widget.getByTestId("whats-live-production"),
          ).toContainText("#3");
          await expect(
            widget.getByTestId("whats-live-production"),
          ).toContainText("production.acme-shop.example.test");
        },
      );
    },
  },
  {
    id: "rollback-with-database",
    title:
      "the owner rolls production back when it runs a database, and reads why a built image was not deployed",
    entryPoint:
      "/modules/antelope-cloud/deployment/:id, POST /api/cloud/services/:id/deployments/:revision/rollback",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await mock("reset");
      await mock("catalog", { entries: [REDIS] });
      await connectThroughApi(ctx, PROJECT);
      await mock("environments", PRODUCTION_ONLY);

      await step(
        ctx,
        "Resources creates the database production runs beside the app",
        async () => {
          await signIn(tab);
          await sidebarLink(page, "Resources").click();
          await page.getByRole("link", { name: /^production/ }).click();
          await page.getByRole("button", { name: "Review plan" }).click();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "Create on production" })
            .click();
          await expect(page.getByRole("dialog")).toBeHidden();
          await expect(page.getByRole("link", { name: /Redis/ })).toContainText(
            "Running",
          );
        },
      );

      const first = await deploy(PRODUCTION, commitOf(3));
      await advance(first, "succeeded");
      const second = await deploy(PRODUCTION, commitOf(4));
      await advance(second, "succeeded");
      const refused = await deploy(PRODUCTION, commitOf(5), NO_PORT);
      await advance(refused, "failed");

      await step(
        ctx,
        "Deployments lists the two that went live and the one that never deployed",
        async () => {
          await openDeployments(page);
          await expect(row(page, "production", "#5")).toContainText("Failed");
          await expect(row(page, "production", "#4")).toContainText("Live");
          await expect(row(page, "production", "#3")).toContainText(
            "Superseded",
          );
        },
      );

      await step(
        ctx,
        "the image with no port says so, not that it failed its health check",
        async () => {
          await row(page, "production", "#5").click();
          await expect(valueOf(page, "Status")).toHaveText(
            "Failed",
            LIVE_UPDATE,
          );
          const reason = page
            .locator('[data-slot="description"]')
            .filter({ hasText: "The service has no port" });
          await expect(reason).toContainText(
            "AntelopeJS Cloud can neither route to it nor check it.",
          );
          await expect(reason).toContainText("production still serves #4.");
        },
      );

      await step(
        ctx,
        "production goes back to the superseded deployment and only the app moves",
        async () => {
          await openDeployments(page);
          await row(page, "production", "#3").click();
          await expect(
            page.getByText("Roll production back to #3", { exact: true }),
          ).toBeVisible();
          await page.getByRole("button", { name: "Roll back" }).click();
          const dialog = page.getByRole("dialog");
          const rollback = page.waitForResponse(
            (answer) =>
              answer.request().method() === "POST" &&
              answer.url().includes("/rollback"),
          );
          await dialog.getByRole("button", { name: "Roll back" }).click();
          expect((await rollback).status()).toBe(200);
          await expect(
            page.getByText("This environment already runs this deployment."),
          ).toBeVisible();

          const recorded = await mockRequests();
          expect(
            recorded.filter((line) => line.endsWith("/rollback")),
          ).toStrictEqual([
            `POST /api/cloud/services/${APP}/deployments/rev-${APP}-3/rollback`,
          ]);

          await openDeployments(page);
          await expect(row(page, "production", "#6")).toContainText("Live");
          await expect(row(page, "production", "#6")).toContainText("Rollback");
        },
      );
    },
  },
];
