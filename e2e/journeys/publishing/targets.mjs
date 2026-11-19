import { expect } from "@playwright/test";
import { PRODUCTION_COMMIT, PROJECT, TALL_VIEWPORT } from "../../pipeline.mjs";
import { LIVE_UPDATE, WORK_BRANCH } from "../../publish.mjs";
import { E2E_PROJECT } from "../../stack.mjs";
import {
  connectThroughApi,
  deploymentRow,
  mock,
  openDeployments,
  ownerTab,
  repository,
  sidebarLink,
  signIn,
  step,
} from "../../support.mjs";

/**
 * @typedef {import("../../support.mjs").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 */

/**
 * A project with one commit on origin and an edit to publish, behind a GitHub-named origin.
 *
 * @returns {Promise<void>}
 */
async function prepareGitHubProject() {
  const { commitAll, git, newGitHubRepository, writeFiles } =
    await repository();
  await newGitHubRepository(E2E_PROJECT);
  await writeFiles(E2E_PROJECT, { "pages/orders.ts": "orders\n" });
  await commitAll(E2E_PROJECT, "Start the project");
  await git(E2E_PROJECT, "push", "--quiet", "origin", WORK_BRANCH);
  await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes\n" });
}

/**
 * Puts a new project with Production and Staging online through the first-run setup, as the owner does.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function setUpWithStaging(page) {
  await page.getByRole("link", { name: "Start the first-run setup" }).click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await mock("device", { decision: "approve" });
  await page.getByRole("button", { name: "Create a project" }).click();
  const planning = page.getByRole("dialog");
  await planning
    .getByRole("textbox", { name: "Project name" })
    .fill("acme-blog");
  await planning.getByRole("button", { name: "Plan this project" }).click();
  await expect(page.getByText("Review the plan, then apply it")).toBeVisible();
  await page.getByRole("button", { name: "Choose environments" }).click();
  const choosing = page.getByRole("dialog");
  await choosing.getByText("Staging · env/staging").click();
  await choosing.getByRole("button", { name: "Save environments" }).click();
  await page.getByRole("button", { name: "Apply plan" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Apply plan" })
    .click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
}

/**
 * Fills the publish form for `branch` and publishes, then delivers the push as GitHub's webhook does.
 *
 * @param {Page} page The owner's page
 * @param {string} stage The environment's name on the button, such as `Staging`
 * @param {string} branch The branch it builds
 * @returns {Promise<void>}
 */
async function publishTo(page, stage, branch) {
  const { git, originBranch } = await repository();
  await page
    .getByRole("textbox", { name: "Commit message" })
    .fill("Add quotes");
  await page.getByRole("radio", { name: branch }).check();
  await page.getByRole("button", { name: `Publish to ${stage}` }).click();
  await expect(page.getByRole("dialog")).toContainText("In your repository");
  await expect
    .poll(() => originBranch(E2E_PROJECT, branch), LIVE_UPDATE)
    .toBe(await git(E2E_PROJECT, "rev-parse", "HEAD"));
  await mock("push", {
    branch,
    commit: await originBranch(E2E_PROJECT, branch),
  });
  await page.keyboard.press("Escape");
}

const PRODUCTION_ONLY = {
  projectId: PROJECT,
  environments: [
    {
      id: "env-production",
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
 * The publish journeys that choose the environment the push goes to, by the
 * environments the project runs.
 *
 * @type {Journey[]}
 */
export const targetJourneys = [
  {
    id: "publish-to-staging-after-setup",
    title: "the owner publishes to Staging right after the setup",
    entryPoint:
      "/modules/antelope-cloud/setup, /modules/antelope-cloud/changes",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      const { originBranch } = await repository();

      await step(
        ctx,
        "the setup puts Production and Staging online, with no environment branch on origin yet",
        async () => {
          await prepareGitHubProject();
          await mock("reset");
          await signIn(tab);
          await setUpWithStaging(page);
          expect(await originBranch(E2E_PROJECT, "env/staging")).toBeNull();
        },
      );

      await step(
        ctx,
        "the publish form offers Staging first, and no Preview that nothing builds",
        async () => {
          await sidebarLink(page, "Unpublished changes").click();
          await expect(
            page.getByRole("radio", { name: "env/staging" }),
          ).toBeVisible();
          await expect(
            page.getByRole("radio", { name: "env/preview" }),
          ).toHaveCount(0);
          await expect(page.getByRole("radio").first()).toHaveAccessibleName(
            "env/staging",
          );
        },
      );

      await step(
        ctx,
        "publishing moves env/staging, and a Staging deployment goes live",
        async () => {
          await publishTo(page, "Staging", "env/staging");
          await openDeployments(page);
          await expect(deploymentRow(page, "staging", "#1")).toContainText(
            "Live",
            LIVE_UPDATE,
          );
        },
      );
    },
  },
  {
    id: "publish-to-only-production",
    tag: "@smoke",
    title:
      "the owner publishes straight to Production when it is the project's only environment",
    entryPoint: "/modules/antelope-cloud/changes",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      await prepareGitHubProject();
      await mock("reset");
      await connectThroughApi(ctx, PROJECT);
      await mock("environments", PRODUCTION_ONLY);
      await signIn(tab);

      await step(ctx, "the publish form offers Production", async () => {
        await sidebarLink(page, "Unpublished changes").click();
        await expect(
          page.getByRole("radio", { name: "env/production" }),
        ).toBeVisible();
      });

      await step(
        ctx,
        "publishing moves env/production, and Production deploys",
        async () => {
          await publishTo(page, "Production", "env/production");
          await openDeployments(page);
          await expect(deploymentRow(page, "production", "#3")).toContainText(
            "Live",
            LIVE_UPDATE,
          );
        },
      );
    },
  },
];
