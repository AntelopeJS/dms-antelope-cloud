import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { z } from "zod";
import { commitAll, git, writeFiles } from "../src/test/helpers/repository";
import { E2E_PROJECT, MOCK_CLOUD_ORIGIN } from "./stack";
import {
  connectProject,
  ensureOwner,
  orderMock,
  saveProof,
  signInAsOwner,
} from "./support";

const ROOT = dirname(E2E_PROJECT);
const BRANCH = "develop";
const LIVE_UPDATE = { timeout: 15_000 };
const BUILD_FAILURE = "pnpm install failed: the lockfile is out of date";

/** The playground's nodemailer module needs a Redis that Preview does not run yet. */
const REDIS = {
  module: "@antelopejs/nodemailer",
  engine: "redis",
  mode: "single",
  label: "Redis",
  version: "7",
  volumeGb: 1,
  instances: 1,
  backups: false,
  connectionVariable: "REDIS_URL",
  monthlyCost: { included: false, currency: "EUR", floor: 1.2, ceiling: 2.4 },
  offered: true,
  requiredTier: "free",
};

/** A project with one commit on origin and an edit to publish; a new origin each time, as the backend caches origin's refs per URL. */
async function prepareProject(): Promise<void> {
  const origin = join(ROOT, `origin-${randomUUID()}.git`);
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(E2E_PROJECT, { recursive: true });
  await git(E2E_PROJECT, "init", "--quiet", `--initial-branch=${BRANCH}`);
  await git(ROOT, "init", "--quiet", "--bare", origin);
  await git(E2E_PROJECT, "remote", "add", "origin", origin);
  await writeFiles(E2E_PROJECT, { "pages/orders.ts": "orders\n" });
  await commitAll(E2E_PROJECT, "Start the project");
  await git(E2E_PROJECT, "push", "--quiet", "origin", BRANCH);
}

async function deployCommit(
  request: APIRequestContext,
  buildFailure?: string,
): Promise<string> {
  const commit = await git(E2E_PROJECT, "rev-parse", "HEAD");
  const answer = await request.post(
    `${MOCK_CLOUD_ORIGIN}/__mock/deployments/commit`,
    {
      data: JSON.stringify({
        environmentId: "env-preview",
        commit,
        buildFailure,
      }),
      headers: { "content-type": "application/json" },
    },
  );
  expect(answer.ok()).toBe(true);
  return z.object({ deploymentId: z.string() }).parse(await answer.json())
    .deploymentId;
}

function advance(
  request: APIRequestContext,
  deploymentId: string,
  status: string,
): Promise<void> {
  return orderMock(
    request,
    "deployments/advance",
    JSON.stringify({ deploymentId, status }),
  );
}

/** A page's link in the module's sidebar. */
function sidebarLink(page: Page, name: string): Locator {
  return page
    .getByRole("navigation")
    .filter({ has: page.getByRole("link", { name: "Overview" }) })
    .getByRole("link", { name, exact: true });
}

function cloudStep(dialog: Locator, id: string): Locator {
  return dialog.getByTestId(`route-cloud-${id}`);
}

/** Publishes the working copy to Preview and waits for the push. */
async function publishToPreview(page: Page, message: string): Promise<Locator> {
  await sidebarLink(page, "Unpublished changes").click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/changes$/);
  await page.getByRole("textbox", { name: "Commit message" }).fill(message);
  await page.getByRole("radio", { name: "env/preview" }).check();
  await page.getByRole("button", { name: "Publish to Preview" }).click();
  const dialog = page.getByRole("dialog");
  await expect(cloudStep(dialog, "build")).toContainText(
    "Waiting for AntelopeJS Cloud",
  );
  return dialog;
}

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

test.beforeEach(async ({ page, request }) => {
  await orderMock(request, "reset");
  await orderMock(request, "catalog", JSON.stringify({ entries: [REDIS] }));
  await prepareProject();
  await signInAsOwner(page);
  await connectProject(page, request);
});

test.afterEach(async ({ page }) => {
  await page.keyboard.press("Escape");
  await sidebarLink(page, "Connection").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(
    page.getByText("Not connected to AntelopeJS Cloud"),
  ).toBeVisible();
});

test("the owner sees the Redis the version adds, publishes it, and follows AntelopeJS Cloud to live without a reload", async ({
  page,
  request,
}) => {
  await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes\n" });

  await test.step("the form says the version adds a Redis to Preview", async () => {
    await sidebarLink(page, "Unpublished changes").click();
    const note = page.getByTestId("publish-note");
    await expect(note).toContainText("This version adds a dependency: Redis");
    await expect(
      note.getByRole("link", { name: "Review plan" }),
    ).toHaveAttribute("href", /resources\?environment=preview$/);
    await saveProof(page, "publish-note");
  });

  const dialog = await publishToPreview(page, "Add the quote page");
  await expect(
    dialog.getByRole("heading", { name: "Publishing" }),
  ).toBeVisible();

  await test.step("the Cloud steps advance as the deployment moves", async () => {
    const deploymentId = await deployCommit(request);
    await advance(request, deploymentId, "building");
    await expect(cloudStep(dialog, "build")).toHaveAttribute(
      "data-state",
      "running",
      LIVE_UPDATE,
    );
    await advance(request, deploymentId, "checking");
    await expect(cloudStep(dialog, "health")).toHaveAttribute(
      "data-state",
      "running",
      LIVE_UPDATE,
    );
    await saveProof(page, "publish-cloud-running");
    await advance(request, deploymentId, "switching");
    await advance(request, deploymentId, "succeeded");
    await expect(
      dialog.getByRole("heading", { name: "v1 is live on Preview" }),
    ).toBeVisible(LIVE_UPDATE);
    await expect(cloudStep(dialog, "switch")).toHaveAttribute(
      "data-state",
      "done",
    );
    await saveProof(page, "publish-cloud-live");
  });
});

test("a deployment that fails on AntelopeJS Cloud says which step failed and what visitors still see", async ({
  page,
  request,
}) => {
  await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes\n" });
  const first = await publishToPreview(page, "Add the quote page");
  const live = await deployCommit(request);
  await advance(request, live, "succeeded");
  await expect(
    first.getByRole("heading", { name: "v1 is live on Preview" }),
  ).toBeVisible(LIVE_UPDATE);
  await page.keyboard.press("Escape");

  await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes, v2\n" });
  const dialog = await publishToPreview(page, "Change the quote page");
  const failing = await deployCommit(request, BUILD_FAILURE);
  await advance(request, failing, "building");
  await advance(request, failing, "failed");

  await expect(
    dialog.getByRole("heading", { name: "v2 failed on Preview" }),
  ).toBeVisible(LIVE_UPDATE);
  const failure = dialog.getByTestId("route-cloud-failure");
  await expect(failure).toContainText(`Failed at the build: ${BUILD_FAILURE}`);
  await expect(failure).toContainText(
    "Visitors still see v1 on Preview: AntelopeJS Cloud kept it serving.",
  );
  await expect(
    failure.getByRole("link", { name: "View deployment" }),
  ).toHaveAttribute("href", new RegExp(`/deployment/${failing}$`));
  await saveProof(page, "publish-cloud-failed");
});

test("Deployments opens with what each environment serves", async ({
  page,
}) => {
  await sidebarLink(page, "Deployments").click();
  const widget = page.getByTestId("whats-live");
  await expect(widget).toContainText("What’s live");
  await expect(widget.getByTestId("whats-live-preview")).toContainText("#4");
  await expect(widget.getByTestId("whats-live-preview")).toContainText(
    "Building",
  );
  await expect(widget.getByTestId("whats-live-production")).toContainText("#3");
  await expect(widget.getByTestId("whats-live-production")).toContainText(
    "production.acme-shop.example.test",
  );
  await saveProof(page, "whats-live");
});
