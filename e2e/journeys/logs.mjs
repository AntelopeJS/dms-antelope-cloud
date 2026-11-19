import { expect } from "@playwright/test";
import { firstLogLines, PRODUCTION_WEB } from "../logs.mjs";
import { PROJECT } from "../pipeline.mjs";
import {
  connectThroughApi,
  dashboardUrl,
  load,
  mock,
  ownerTab,
  signIn,
  step,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("../support.mjs").Ctx} Ctx
 * @typedef {import("@playwright/test").Page} Page
 */

const PRODUCTION_LOGS =
  "/modules/antelope-cloud/logs?environment=env-production";
/** Past the 30 s a busy log read asks the viewer to wait, as the mock's `Retry-After` says. */
const AFTER_THE_BUSY_WAIT = { timeout: 45_000 };

/**
 * Starts as the Logs journeys do: the mock reset, the workspace connected to
 * acme-shop through the module's routes, and the owner signed in.
 *
 * @param {Ctx} ctx The journey
 * @returns {Promise<Page>} The owner's page
 */
async function startConnected(ctx) {
  const tab = await ownerTab(ctx);
  await mock("reset");
  await connectThroughApi(ctx, PROJECT);
  await signIn(tab);
  return tab.page;
}

/**
 * Opens the Logs page on Production and waits for its first stream.
 *
 * @param {Ctx} ctx The journey
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
function openProductionLogs(ctx, page) {
  return load(
    page,
    () => page.goto(dashboardUrl(ctx, PRODUCTION_LOGS)),
    firstLogLines,
  );
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "level-filter-and-search",
    tag: "@smoke",
    title:
      "the owner narrows the lines to warnings and errors, then errors, then back to all, and searches them",
    entryPoint: PRODUCTION_LOGS,
    async run(ctx) {
      const page = await startConnected(ctx);
      const lines = page.getByTestId("log-line");
      const level = (/** @type {string} */ name) =>
        page.getByRole("group", { name: "Level" }).getByRole("button", {
          name,
        });

      await step(
        ctx,
        "Logs shows an info, a warning and an error line",
        async () => {
          await openProductionLogs(ctx, page);
          await expect(lines).toHaveCount(2);
          await mock("deployments/log", {
            serviceId: PRODUCTION_WEB,
            level: "error",
            message: "Payment provider timed out",
          });
          await expect(lines).toHaveCount(3);
        },
      );

      await step(ctx, "Warn+ hides the info line", async () => {
        await level("Warn+").click();
        await expect(level("Warn+")).toHaveAttribute("aria-pressed", "true");
        await expect(lines).toHaveCount(2);
        await expect(
          lines.filter({ hasText: "Listening on port 3000" }),
        ).toHaveCount(0);
      });

      await step(ctx, "Error keeps the error line only", async () => {
        await level("Error").click();
        await expect(lines).toHaveCount(1);
        await expect(lines).toContainText("Payment provider timed out");
      });

      await step(
        ctx,
        "All brings every line back, and a search keeps the lines that match",
        async () => {
          await level("All").click();
          await expect(lines).toHaveCount(3);
          await page
            .getByRole("textbox", { name: "Search lines" })
            .fill("orders");
          await expect(lines).toHaveCount(1);
          await expect(lines).toContainText("Slow query on orders took 812 ms");
        },
      );
    },
  },
  {
    id: "sleeping-environment",
    title:
      "Logs says when the environment sleeps, still shows the lines it printed before, and says live once it wakes and prints",
    entryPoint: `${PRODUCTION_LOGS}, POST /__mock/deployments/sleep`,
    async run(ctx) {
      const page = await startConnected(ctx);
      const lines = page.getByTestId("log-line");
      await mock("deployments/sleep", {
        serviceId: PRODUCTION_WEB,
        sleeping: true,
      });

      await step(
        ctx,
        "a sleeping environment says so and still shows its earlier lines",
        async () => {
          await openProductionLogs(ctx, page);
          await expect(page.getByText("production is sleeping")).toBeVisible();
          await expect(
            page.getByText(
              "Its replicas are scaled to zero. Logs resume when someone opens it.",
            ),
          ).toBeVisible();
          await expect(lines).toHaveCount(2);
          await expect(page.getByTestId("log-live")).toBeHidden();
        },
      );

      await step(
        ctx,
        "a line printed once it wakes says live without a reload",
        async () => {
          await mock("deployments/sleep", {
            serviceId: PRODUCTION_WEB,
            sleeping: false,
          });
          await mock("deployments/log", {
            serviceId: PRODUCTION_WEB,
            level: "info",
            message: "Woke up",
          });
          await expect(lines).toHaveCount(3);
          await expect(page.getByText("production is sleeping")).toBeHidden();
          await expect(page.getByTestId("log-live")).toBeVisible();
        },
      );
    },
  },
  {
    id: "busy-log-reads",
    title:
      "when every log stream of the workspace is taken, Logs says when it tries again, then shows the lines once AntelopeJS Cloud lets it read",
    entryPoint: `${PRODUCTION_LOGS}, POST /__mock/deployments/busy`,
    async run(ctx) {
      const page = await startConnected(ctx);
      const lines = page.getByTestId("log-line");
      await mock("deployments/busy", { times: 1 });

      await step(
        ctx,
        "a log read answered 429 says every stream is taken and when it tries again",
        async () => {
          await openProductionLogs(ctx, page);
          await expect(
            page.getByText("Every log stream of this workspace is taken"),
          ).toBeVisible();
          await expect(page.getByText(/^Trying again at /)).toBeVisible();
          await expect(lines).toHaveCount(0);
        },
      );

      await step(
        ctx,
        "after the wait the viewer reads again and shows the lines",
        async () => {
          await expect(lines).toHaveCount(2, AFTER_THE_BUSY_WAIT);
          await expect(
            page.getByText("Every log stream of this workspace is taken"),
          ).toBeHidden();
          await expect(page.getByTestId("log-live")).toBeVisible();
        },
      );
    },
  },
];
