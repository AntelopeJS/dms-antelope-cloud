import { expect } from "@playwright/test";
import {
  environmentRow,
  openPage,
  pipeline,
  PRODUCTION_BRANCH,
  PROJECT,
  short,
  TALL_VIEWPORT,
} from "../pipeline.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import {
  connectThroughApi,
  mock,
  mockRequests,
  moduleRoute,
  ownerTab,
  repository,
  signIn,
  step,
} from "../support.mjs";

/** @typedef {import("../support.mjs").Journey} Journey */

const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;
const FOLLOWED_DEPLOYMENT_TIMEOUT_MS = 15_000;
/** Long enough for an event of the project to reach the page, which takes milliseconds. */
const EVENT_ARRIVAL_MS = 1_000;
/** The menu of a table row's actions that do not show inline, such as Delete. */
const ROW_ACTIONS = /^(Row actions|Actions for .+)$/;

/**
 * Tells the page its browser tab went behind another one or came back, which
 * Playwright's pages never do by themselves.
 *
 * @param {import("@playwright/test").Page} page The page
 * @param {DocumentVisibilityState} state What the page sees
 * @returns {Promise<void>}
 */
function setVisibility(page, state) {
  return page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "promote-staging-and-plan-limit",
    title:
      "the owner promotes Staging to Production by a push of env/production, and a plan with no room refuses a new environment",
    entryPoint:
      "/modules/antelope-cloud/environments, POST /__mock/push, POST /__mock/plan",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      const { newGitHubRepository, originBranch, pushPipeline } =
        await repository();
      await mock("reset");
      await connectThroughApi(ctx, PROJECT);
      await newGitHubRepository(E2E_PROJECT);
      const commits = await pushPipeline(E2E_PROJECT);
      const { projectId, environments } = pipeline(commits);
      await mock("environments", {
        projectId,
        environments: environments.toReversed(),
      });

      await step(ctx, "Environments lists the pipeline in order", async () => {
        await signIn(tab);
        await openPage(page, "Environments");
        await expect(environmentRow(page, "env/")).toContainText([
          `#6 · ${short(commits.preview)}`,
          `#5 · ${short(commits.staging)}`,
          `#2 · ${short(commits.production)}`,
        ]);
      });

      await step(
        ctx,
        "promoting Staging moves env/production on origin to its commit, and asks AntelopeJS Cloud for no build",
        async () => {
          await environmentRow(page, "env/staging")
            .getByRole("button", { name: "Promote to Production" })
            .click();
          const dialog = page.getByRole("dialog");
          await expect(
            dialog.getByText("Promote #5 to Production?"),
          ).toBeVisible();
          await dialog
            .getByRole("button", { name: "Promote to Production" })
            .click();
          await expect(dialog).toBeHidden();
          await expect
            .poll(() => originBranch(E2E_PROJECT, PRODUCTION_BRANCH))
            .toBe(commits.staging);
          expect(JSON.stringify(await mockRequests())).not.toContain(
            PROMOTION_REQUEST,
          );
        },
      );

      await step(
        ctx,
        "once AntelopeJS Cloud deploys the push, the open page shows Production serving Staging's version without a reload",
        async () => {
          await mock("push", {
            branch: PRODUCTION_BRANCH,
            commit: await originBranch(E2E_PROJECT, PRODUCTION_BRANCH),
          });
          await expect(environmentRow(page, "env/production")).toContainText(
            `#3 · ${short(commits.staging)}`,
            { timeout: FOLLOWED_DEPLOYMENT_TIMEOUT_MS },
          );
        },
      );

      await step(
        ctx,
        "a plan with no room left refuses a new environment, and says which plans have it",
        async () => {
          await mock("plan", { environmentsPerProject: 3 });
          await page.getByRole("button", { name: "New environment" }).click();
          const dialog = page.getByRole("dialog");
          await dialog.getByRole("textbox", { name: "Name" }).fill("qa");
          await dialog
            .getByRole("button", { name: "Create environment" })
            .click();
          await expect(
            page.getByText(
              "Your plan includes no more environments. Free runs Production only; Hobby adds Staging.",
            ),
          ).toBeVisible();
        },
      );
    },
  },
  {
    id: "create-and-delete-environment",
    tag: "@smoke",
    title:
      "the owner creates an environment that builds env/<name>, then deletes it once its name is typed, and Production offers no Delete",
    entryPoint: "/modules/antelope-cloud/environments",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      await (await repository()).newGitHubRepository(E2E_PROJECT);
      await mock("reset");
      await connectThroughApi(ctx, PROJECT);

      await step(
        ctx,
        "Environments offers no Delete on the protected Production",
        async () => {
          await signIn(tab);
          await openPage(page, "Environments");
          await expect(environmentRow(page, "env/production")).toBeVisible();
          await expect(
            environmentRow(page, "env/production").getByRole("button", {
              name: ROW_ACTIONS,
            }),
          ).toHaveCount(0);
        },
      );

      await step(ctx, "a new environment named qa builds env/qa", async () => {
        await page.getByRole("button", { name: "New environment" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("textbox", { name: "Name" }).fill("qa");
        await dialog
          .getByRole("button", { name: "Create environment" })
          .click();
        await expect(dialog).toBeHidden();
        await expect(environmentRow(page, "env/qa")).toContainText("Qa");
      });

      await step(
        ctx,
        "in a hidden browser tab, the page does not read the environments when one is created, and reads them once when the tab shows again",
        async () => {
          await setVisibility(page, "hidden");
          /** @type {string[]} */
          const reads = [];
          page.on("request", (request) => {
            const { pathname } = new URL(request.url());
            if (pathname.endsWith("/environments/rows")) reads.push(pathname);
          });
          await moduleRoute(ctx, "POST", "environments/create", {
            name: "beta",
          });
          await page.waitForTimeout(EVENT_ARRIVAL_MS);
          expect(reads).toHaveLength(0);
          await setVisibility(page, "visible");
          await expect(environmentRow(page, "env/beta")).toBeVisible();
          expect(reads).toHaveLength(1);
        },
      );

      await step(
        ctx,
        "Delete asks for the environment's name, then removes it",
        async () => {
          await environmentRow(page, "env/qa")
            .getByRole("button", { name: ROW_ACTIONS })
            .click();
          await page.getByRole("menuitem", { name: "Delete" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Delete Qa?")).toBeVisible();
          await dialog.getByRole("textbox").fill("qa");
          await dialog
            .getByRole("button", { name: "Delete environment" })
            .click();
          await expect(dialog).toBeHidden();
          await expect(environmentRow(page, "env/qa")).toHaveCount(0);
          await expect(environmentRow(page, "env/production")).toBeVisible();
        },
      );
    },
  },
];
