import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "@playwright/test";
import { z } from "zod";
import { REDIS } from "./catalog.mjs";
import { E2E_PROJECT } from "./stack.mjs";
import {
  connectThroughDashboard,
  mock,
  repository,
  sidebarLink,
  signIn,
} from "./support.mjs";

/**
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("@playwright/test").Locator} Locator
 */

/** The branch the project's work is committed on. */
export const WORK_BRANCH = "develop";
/** How long the open page may take to show what the mock cloud moved. */
export const LIVE_UPDATE = { timeout: 15_000 };

const deploymentSchema = z.object({ deploymentId: z.string() });

/**
 * A project with one commit on origin and an edit to publish; a new origin
 * each time, as the backend caches origin's refs per URL.
 *
 * @returns {Promise<void>}
 */
async function prepareProject() {
  const { commitAll, git, writeFiles } = await repository();
  const root = dirname(E2E_PROJECT);
  const origin = join(root, `origin-${randomUUID()}.git`);
  await rm(root, { recursive: true, force: true });
  await mkdir(E2E_PROJECT, { recursive: true });
  await git(E2E_PROJECT, "init", "--quiet", `--initial-branch=${WORK_BRANCH}`);
  await git(root, "init", "--quiet", "--bare", origin);
  await git(E2E_PROJECT, "remote", "add", "origin", origin);
  await writeFiles(E2E_PROJECT, { "pages/orders.ts": "orders\n" });
  await commitAll(E2E_PROJECT, "Start the project");
  await git(E2E_PROJECT, "push", "--quiet", "origin", WORK_BRANCH);
}

/**
 * Starts as the publish journeys do: the mock reset with a catalog that
 * holds the Redis the playground needs, a project to publish, and the owner
 * signed in and connected to acme-shop through the dashboard.
 *
 * @param {import("@antelopejs/dms/e2e").Tab} tab The owner's tab
 * @returns {Promise<void>}
 */
export async function startConnectedWithAProject(tab) {
  await mock("reset");
  await mock("catalog", { entries: [REDIS] });
  await prepareProject();
  await signIn(tab);
  await connectThroughDashboard(tab.page);
}

/**
 * Starts a queued deployment of the project's HEAD on Preview, as the cloud
 * does once it sees the push, and answers its id.
 *
 * @param {string} [buildFailure] The summary its build fails with, none for a build that succeeds
 * @returns {Promise<string>} The deployment's id
 */
export async function deployHead(buildFailure) {
  const commit = await (
    await repository()
  ).git(E2E_PROJECT, "rev-parse", "HEAD");
  const answer = await mock("deployments/commit", {
    environmentId: "env-preview",
    commit,
    buildFailure,
  });
  return deploymentSchema.parse(answer).deploymentId;
}

/**
 * Starts a queued deployment of `commit` on an environment and answers its id.
 *
 * @param {string} environmentId The environment
 * @param {string} commit The commit
 * @param {string} [failureKey] The cloud's reason it ends with once advanced to `failed`
 * @returns {Promise<string>} The deployment's id
 */
export async function deploy(environmentId, commit, failureKey) {
  const answer = await mock("deployments/commit", {
    environmentId,
    commit,
    failureKey,
  });
  return deploymentSchema.parse(answer).deploymentId;
}

/**
 * Moves a deployment of the mock cloud to `status`.
 *
 * @param {string} deploymentId The deployment
 * @param {string} status Its new status, such as `building` or `succeeded`
 * @returns {Promise<unknown>} The control's answer
 */
export function advance(deploymentId, status) {
  return mock("deployments/advance", { deploymentId, status });
}

/**
 * A Cloud step of the publish dialog.
 *
 * @param {Locator} dialog The publish dialog
 * @param {string} id The step, such as `build` or `health`
 * @returns {Locator} The step
 */
export function cloudStep(dialog, id) {
  return dialog.getByTestId(`route-cloud-${id}`);
}

/**
 * Publishes the working copy to Preview and waits for the push.
 *
 * @param {Page} page The owner's page
 * @param {string} message The commit message
 * @returns {Promise<Locator>} The publish dialog
 */
export async function publishToPreview(page, message) {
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
