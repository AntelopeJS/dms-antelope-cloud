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
  ownerTab,
  repository,
  signIn,
  step,
} from "../support.mjs";

/** @typedef {import("../support.mjs").Journey} Journey */

const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;
const FOLLOWED_DEPLOYMENT_TIMEOUT_MS = 15_000;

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
      const { newGitHubRepository, originBranch, pushPipeline } = repository();
      await mock("reset");
      await connectThroughApi(ctx, PROJECT);
      await newGitHubRepository(E2E_PROJECT);
      const commits = await pushPipeline(E2E_PROJECT);
      await mock("environments", pipeline(commits));

      await step(ctx, "Environments lists the pipeline in order", async () => {
        await signIn(tab);
        await openPage(page, "Environments");
        await expect(environmentRow(page, "env/staging")).toContainText(
          `#5 · ${short(commits.staging)}`,
        );
        await expect(environmentRow(page, "env/production")).toContainText(
          `#2 · ${short(commits.production)}`,
        );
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
];
