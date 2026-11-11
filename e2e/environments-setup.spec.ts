import {
  type APIRequestContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import {
  newGitHubRepository,
  originBranch,
  type PipelineCommits,
  pushPipeline,
} from "../src/test/helpers/repository";
import {
  connectProject,
  controlMock,
  type JsonObject,
  startSignedOut,
} from "./dashboard";
import { ensureOwner, saveProof, signIn, valueOf } from "./session";
import { E2E_PROJECT, MOCK_CLOUD_ORIGIN } from "./stack";

const PROJECT = "prj-acme-shop";
const PRODUCTION_BRANCH = "env/production";
const PRODUCTION_COMMIT = "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3";
const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;
const FOLLOWED_DEPLOYMENT_TIMEOUT_MS = 15_000;

function production(commit: string, branch: string | null): JsonObject {
  return {
    id: "env-production",
    name: "production",
    branch,
    url: "https://acme-shop.example.test",
    isProtected: true,
    serving: { number: 2, commit },
    services: ["web"],
  };
}

function preview(commit: string): JsonObject {
  return {
    id: "env-preview",
    name: "preview",
    branch: "env/preview",
    url: "https://acme-shop-preview.example.test",
    serving: { number: 6, commit },
  };
}

function pipeline(commits: PipelineCommits): JsonObject {
  return {
    projectId: PROJECT,
    environments: [
      preview(commits.preview),
      {
        id: "env-staging",
        name: "staging",
        branch: "env/staging",
        serving: { number: 5, commit: commits.staging },
      },
      production(commits.production, PRODUCTION_BRANCH),
    ],
  };
}

function short(commit: string): string {
  return commit.slice(0, 7);
}

async function recordedRequests(request: APIRequestContext): Promise<string> {
  const recorded = await request.get(`${MOCK_CLOUD_ORIGIN}/__mock/requests`);
  return JSON.stringify(await recorded.json());
}

test.use({ viewport: { width: 1280, height: 1400 } });

test.beforeAll(async ({ playwright }) => {
  await newGitHubRepository(E2E_PROJECT);
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

test.afterAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await startSignedOut(request);
  await request.dispose();
});

async function openPage(page: Page, label: string): Promise<void> {
  await page.getByRole("link", { name: label, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: label, level: 1 }),
  ).toBeVisible();
}

function environmentRow(page: Page, branch: string) {
  return page.getByRole("row").filter({ hasText: branch });
}

test("the owner puts a new project online through the first-run setup", async ({
  page,
  request,
}) => {
  await startSignedOut(request);

  await test.step("the Overview's call to action opens the setup, which starts at Connect", async () => {
    await signIn(page);
    await page.getByRole("link", { name: "Start the first-run setup" }).click();
    await expect(
      page.getByRole("heading", { name: "First-run setup", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText("Not connected to AntelopeJS Cloud"),
    ).toBeVisible();
    await expect(valueOf(page, "1 · Connect")).toContainText("Now");
    await saveProof(page, "setup-connect");
  });

  await test.step("Connect shows the code, and its approval moves to Project", async () => {
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(page.getByText("MOCK-CODE")).toBeVisible();
    await saveProof(page, "setup-code");
    await controlMock(request, "device", { decision: "approve" });
    await expect(
      page.getByText("Choose the project", { exact: true }),
    ).toBeVisible();
    await expect(valueOf(page, "1 · Connect")).toContainText("Done");
    await saveProof(page, "setup-project");
  });

  await test.step("the owner plans a new project, which AntelopeJS Cloud does not have yet", async () => {
    await page.getByRole("button", { name: "Create a project" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Create a project")).toBeVisible();
    await dialog
      .getByRole("textbox", { name: "Project name" })
      .fill("acme-blog");
    await dialog.getByRole("button", { name: "Plan this project" }).click();
    await expect(
      page.getByText("Review the plan, then apply it"),
    ).toBeVisible();
    await expect(valueOf(page, "Project")).toContainText("acme-blog");
    const projects = await request.get(`${MOCK_CLOUD_ORIGIN}/__mock/requests`);
    expect(JSON.stringify(await projects.json())).not.toContain(
      "POST /api/cloud/projects/",
    );
    await saveProof(page, "setup-plan");
  });

  await test.step("the owner adds Staging to the plan", async () => {
    await page.getByRole("button", { name: "Choose environments" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Staging · env/staging").click();
    await dialog.getByRole("button", { name: "Save environments" }).click();
    await expect(valueOf(page, "Staging")).toContainText("env/staging");
    await saveProof(page, "setup-plan-staging");
  });

  await test.step("applying the plan puts the project online and lands on the Overview", async () => {
    await page.getByRole("button", { name: "Apply plan" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Apply the plan?")).toBeVisible();
    await dialog.getByRole("button", { name: "Apply plan" }).click();
    await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
    await expect(
      page.getByRole("heading", { name: "Overview", level: 1 }),
    ).toBeVisible();
    await expect(valueOf(page, "Project")).toContainText("acme-blog");
    await saveProof(page, "setup-done");
  });

  await test.step("the Environments page lists Production and Staging", async () => {
    await openPage(page, "Environments");
    await expect(environmentRow(page, "env/staging")).toBeVisible();
    await expect(environmentRow(page, "env/production")).toContainText(
      "Production",
    );
    await saveProof(page, "setup-environments");
  });
});

test("the owner promotes Staging to Production by a push of env/production, and a plan with no room refuses a new environment", async ({
  page,
  request,
}) => {
  const api = await startSignedOut(request);
  await connectProject(api, request, PROJECT);
  await newGitHubRepository(E2E_PROJECT);
  const commits = await pushPipeline(E2E_PROJECT);
  await controlMock(request, "environments", pipeline(commits));

  await test.step("Environments lists the pipeline in order", async () => {
    await signIn(page);
    await openPage(page, "Environments");
    await expect(environmentRow(page, "env/staging")).toContainText(
      `#5 · ${short(commits.staging)}`,
    );
    await expect(environmentRow(page, "env/production")).toContainText(
      `#2 · ${short(commits.production)}`,
    );
    await saveProof(page, "environments-pipeline");
  });

  await test.step("promoting Staging moves env/production on origin to its commit, and asks AntelopeJS Cloud for no build", async () => {
    await environmentRow(page, "env/staging")
      .getByRole("button", { name: "Promote to Production" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Promote #5 to Production?")).toBeVisible();
    await saveProof(page, "environments-promote-dialog");
    await dialog.getByRole("button", { name: "Promote to Production" }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => originBranch(E2E_PROJECT, PRODUCTION_BRANCH))
      .toBe(commits.staging);
    expect(await recordedRequests(request)).not.toContain(PROMOTION_REQUEST);
    await saveProof(page, "environments-pushed");
  });

  await test.step("once AntelopeJS Cloud deploys the push, the open page shows Production serving Staging's version without a reload", async () => {
    await controlMock(request, "push", {
      branch: PRODUCTION_BRANCH,
      commit: await originBranch(E2E_PROJECT, PRODUCTION_BRANCH),
    });
    await expect(environmentRow(page, "env/production")).toContainText(
      `#3 · ${short(commits.staging)}`,
      { timeout: FOLLOWED_DEPLOYMENT_TIMEOUT_MS },
    );
    await saveProof(page, "environments-promoted");
  });

  await test.step("a plan with no room left refuses a new environment, and says which plans have it", async () => {
    await controlMock(request, "plan", { environmentsPerProject: 3 });
    await page.getByRole("button", { name: "New environment" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name" }).fill("qa");
    await dialog.getByRole("button", { name: "Create environment" }).click();
    await expect(
      page.getByText(
        "Your plan includes no more environments. Free runs Production only; Hobby adds Staging.",
      ),
    ).toBeVisible();
    await saveProof(page, "environments-plan-limit");
  });
});

test("the Overview says what runs where, a failed build, and a project with one environment", async ({
  page,
  request,
}) => {
  const api = await startSignedOut(request);

  await test.step("a workspace not connected is asked to put the project online", async () => {
    await signIn(page);
    await expect(
      page.getByText("Put this project online with AntelopeJS Cloud"),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Start the first-run setup" }),
    ).toBeVisible();
    await saveProof(page, "overview-not-connected");
  });

  await test.step("a failed build of a Production that tracks no branch shows beside the version that kept the traffic", async () => {
    await connectProject(api, request, PROJECT);
    await controlMock(request, "environments", {
      projectId: PROJECT,
      environments: [
        preview("6".repeat(40)),
        production(PRODUCTION_COMMIT, null),
      ],
    });
    await controlMock(request, "fail-next-build");
    await api.post("environments", "/promote?environment=env-preview");
    expect(await recordedRequests(request)).toContain(PROMOTION_REQUEST);
    await page.reload();
    await expect(valueOf(page, "Project")).toContainText("acme-shop");
    await expect(
      page.getByText("#3 failed · #2 keeps the traffic"),
    ).toBeVisible();
    await saveProof(page, "overview-failed-build");
  });

  await test.step("a project with one environment is told to add Staging", async () => {
    await controlMock(request, "environments", {
      projectId: PROJECT,
      environments: [production(PRODUCTION_COMMIT, PRODUCTION_BRANCH)],
    });
    await page.reload();
    await expect(page.getByText("Test before going live")).toBeVisible();
    await saveProof(page, "overview-one-environment");
  });
});
