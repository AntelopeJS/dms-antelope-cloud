import {
  type APIRequestContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import {
  commitAll,
  git,
  newGitHubRepository,
  originBranch,
  writeFiles,
} from "../src/test/helpers/repository";
import {
  connectProject,
  controlMock,
  type JsonObject,
  startSignedOut,
} from "./dashboard";
import { ensureOwner, saveProof, signIn } from "./session";
import { E2E_PROJECT } from "./stack";
import { deploymentRow, openDeployments, sidebarLink } from "./support";

const PROJECT = "prj-acme-shop";
const WORK_BRANCH = "develop";
const LIVE_UPDATE = { timeout: 15_000 };

/** A project with one commit on origin and an edit to publish, behind a GitHub-named origin. */
async function prepareProject(): Promise<void> {
  await newGitHubRepository(E2E_PROJECT);
  await writeFiles(E2E_PROJECT, { "pages/orders.ts": "orders\n" });
  await commitAll(E2E_PROJECT, "Start the project");
  await git(E2E_PROJECT, "push", "--quiet", "origin", WORK_BRANCH);
  await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes\n" });
}

/** Puts a new project with Production and Staging online through the first-run setup, as the owner does. */
async function setUpWithStaging(
  page: Page,
  request: APIRequestContext,
): Promise<void> {
  await page.getByRole("link", { name: "Start the first-run setup" }).click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await controlMock(request, "device", { decision: "approve" });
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

/** Fills the publish form for `branch` and publishes, then delivers the push as GitHub's webhook does. */
async function publishTo(
  page: Page,
  request: APIRequestContext,
  stage: string,
  branch: string,
): Promise<void> {
  await page
    .getByRole("textbox", { name: "Commit message" })
    .fill("Add quotes");
  await page.getByRole("radio", { name: branch }).check();
  await page.getByRole("button", { name: `Publish to ${stage}` }).click();
  await expect(page.getByRole("dialog")).toContainText("In your repository");
  await expect
    .poll(() => originBranch(E2E_PROJECT, branch), LIVE_UPDATE)
    .toBe(await git(E2E_PROJECT, "rev-parse", "HEAD"));
  await controlMock(request, "push", {
    branch,
    commit: await originBranch(E2E_PROJECT, branch),
  });
  await page.keyboard.press("Escape");
}

const PRODUCTION_ONLY: JsonObject = {
  projectId: PROJECT,
  environments: [
    {
      id: "env-production",
      name: "production",
      branch: "env/production",
      url: "https://production.acme-shop.example.test",
      isProtected: true,
      serving: {
        number: 2,
        commit: "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3",
      },
      services: ["web"],
    },
  ],
};

test.use({ viewport: { width: 1280, height: 1400 } });

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

test.afterAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await startSignedOut(request);
  await request.dispose();
});

test("the owner publishes to Staging right after the setup", async ({
  page,
  request,
}) => {
  await test.step("the setup puts Production and Staging online, with no environment branch on origin yet", async () => {
    await prepareProject();
    await startSignedOut(request);
    await signIn(page);
    await setUpWithStaging(page, request);
    expect(await originBranch(E2E_PROJECT, "env/staging")).toBeNull();
  });

  await test.step("the publish form offers Staging first, and no Preview that nothing builds", async () => {
    await sidebarLink(page, "Unpublished changes").click();
    await expect(
      page.getByRole("radio", { name: "env/staging" }),
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: "env/preview" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("radio").first()).toHaveAccessibleName(
      "env/staging",
    );
    await saveProof(page, "publish-environments-staging-offered");
  });

  await test.step("publishing moves env/staging, and a Staging deployment goes live", async () => {
    await publishTo(page, request, "Staging", "env/staging");
    await openDeployments(page);
    await expect(deploymentRow(page, "staging", "#1")).toContainText(
      "Live",
      LIVE_UPDATE,
    );
    await saveProof(page, "publish-environments-staging-live");
  });
});

test("the owner publishes straight to Production when it is the project's only environment", async ({
  page,
  request,
}) => {
  await prepareProject();
  const api = await startSignedOut(request);
  await connectProject(api, request, PROJECT);
  await controlMock(request, "environments", PRODUCTION_ONLY);
  await signIn(page);

  await test.step("the publish form offers Production", async () => {
    await sidebarLink(page, "Unpublished changes").click();
    await expect(
      page.getByRole("radio", { name: "env/production" }),
    ).toBeVisible();
    await saveProof(page, "publish-environments-production-offered");
  });

  await test.step("publishing moves env/production, and Production deploys", async () => {
    await publishTo(page, request, "Production", "env/production");
    await openDeployments(page);
    await expect(deploymentRow(page, "production", "#3")).toContainText(
      "Live",
      LIVE_UPDATE,
    );
    await saveProof(page, "publish-environments-production-live");
  });
});
