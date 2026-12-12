import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "@playwright/test";
import {
  advance,
  cloudStep,
  deployHead,
  LIVE_UPDATE,
  publishToPreview,
  startConnectedWithAProject,
  WORK_BRANCH,
} from "../publish.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import { targetJourneys } from "./publishing/targets.mjs";
import {
  ownerTab,
  repository,
  sidebarLink,
  signIn,
  step,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("@playwright/test").Locator} Locator
 * @typedef {{ root: string, origin: string, other: string }} Origin The project's bare origin, at a new path for each journey, and where a second clone of it goes
 */

const BUILD_FAILURE = "pnpm install failed: the lockfile is out of date";

/**
 * Where a journey's project keeps its origin: a new path each time, as the
 * backend reuses origin's refs per origin URL for 30 s.
 *
 * @returns {Origin} The paths
 */
function newOrigin() {
  const root = dirname(E2E_PROJECT);
  return {
    root,
    origin: join(root, `origin-${randomUUID()}.git`),
    other: join(root, "other"),
  };
}

/**
 * A project published once as v1 to Preview, then edited: one file added,
 * one modified, one deleted.
 *
 * @param {Origin} paths Where its origin goes
 * @returns {Promise<void>}
 */
async function preparePublishedProject(paths) {
  const { commitAll, git, removeFile, tagRelease, writeFiles } =
    await repository();
  await rm(paths.root, { recursive: true, force: true });
  await mkdir(E2E_PROJECT, { recursive: true });
  await git(E2E_PROJECT, "init", "--quiet", `--initial-branch=${WORK_BRANCH}`);
  await git(paths.root, "init", "--quiet", "--bare", paths.origin);
  await git(E2E_PROJECT, "remote", "add", "origin", paths.origin);
  await writeFiles(E2E_PROJECT, {
    "pages/orders/list.ts": 'export const columns = ["number"];\n',
    "pages/legacy/rfq.ts":
      "export const legacy = true;\nexport const rfq = 1;\n",
  });
  await commitAll(E2E_PROJECT, "Start the project");
  await tagRelease(E2E_PROJECT, 1, "v1 · First version");
  await git(E2E_PROJECT, "branch", "env/preview");
  await git(
    E2E_PROJECT,
    "push",
    "--quiet",
    "origin",
    WORK_BRANCH,
    "release/v1",
    "env/preview",
  );
  await writeFiles(E2E_PROJECT, {
    "pages/quotes/detail.ts":
      "export const quote = 1;\nexport const detail = 2;\nexport const total = 3;\n",
    "pages/orders/list.ts": 'export const columns = ["number", "customer"];\n',
  });
  await removeFile(E2E_PROJECT, "pages/legacy/rfq.ts");
}

/**
 * Puts a commit on origin's work branch that the project does not have.
 *
 * @param {Origin} paths The project's origin
 * @returns {Promise<void>}
 */
async function advanceOrigin(paths) {
  const { commitAll, git, writeFiles } = await repository();
  await git(
    paths.root,
    "clone",
    "--quiet",
    "--branch",
    WORK_BRANCH,
    paths.origin,
    paths.other,
  );
  await writeFiles(paths.other, { "README.md": "Edited on another machine\n" });
  await commitAll(paths.other, "Edit on another machine");
  await git(paths.other, "push", "--quiet", "origin", WORK_BRANCH);
}

/**
 * Opens Unpublished changes from another page, so that it reads the summary again.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function reopenChanges(page) {
  await page.getByRole("link", { name: "Versions" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/versions$/);
  await page.getByRole("link", { name: "Unpublished changes" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/changes$/);
}

/**
 * Fills the publish form for Preview and publishes.
 *
 * @param {Page} page The owner's page
 * @param {string} message The commit message
 * @returns {Promise<void>}
 */
async function publish(page, message) {
  await page.getByRole("textbox", { name: "Commit message" }).fill(message);
  await page.getByRole("radio", { name: "env/preview" }).check();
  await page.getByRole("button", { name: "Publish to Preview" }).click();
}

/**
 * Expects the log box of a failed publish to end where the failure alert
 * above it ends, and to scroll its long and many lines within itself.
 *
 * @param {Locator} scope Where the log and the alert are
 * @returns {Promise<void>}
 */
async function expectLogContained(scope) {
  const log = scope.getByTestId("route-log");
  const [logBox, alertBox] = await Promise.all([
    log.boundingBox(),
    scope.getByTestId("route-failure").boundingBox(),
  ]);
  expect(logBox).not.toBeNull();
  expect(alertBox).not.toBeNull();
  expect((logBox?.x ?? 0) + (logBox?.width ?? 0)).toBeLessThanOrEqual(
    (alertBox?.x ?? 0) + (alertBox?.width ?? 0) + 1,
  );
  expect(
    await log.evaluate((box) => [
      box.scrollWidth > box.clientWidth,
      box.scrollHeight > box.clientHeight,
    ]),
  ).toEqual([true, true]);
}

/**
 * Publishes after origin's branch moved ahead, and expects the push refused with nothing on origin.
 *
 * @param {Page} page The owner's page
 * @param {Origin} paths The project's origin
 * @returns {Promise<void>}
 */
async function publishRefusedByOrigin(page, paths) {
  const { refObject, writeFiles } = await repository();
  await advanceOrigin(paths);
  await writeFiles(E2E_PROJECT, {
    "pages/quotes/detail.ts": "export const quote = 2;\n",
  });
  const originBranch = await refObject(
    paths.origin,
    `refs/heads/${WORK_BRANCH}`,
  );
  await page.getByRole("link", { name: "Unpublished changes" }).click();
  await publish(page, "Change the quote detail");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Publish failed" }),
  ).toBeVisible();
  await expect(dialog).toContainText(
    `origin has commits on ${WORK_BRANCH} that this copy does not have. Pull them, then publish again.`,
  );
  await expect(dialog).toContainText("Nothing reached origin");
  await expect(dialog).toContainText("Your version is saved locally");
  await expect(dialog.getByTestId("route-log")).toContainText(
    "[rejected] (fetch first)",
  );
  await expectLogContained(dialog);
  expect(await refObject(paths.origin, `refs/heads/${WORK_BRANCH}`)).toBe(
    originBranch,
  );
  expect(await refObject(paths.origin, "refs/tags/release/v3")).toBeNull();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/**
 * Expects the Changes page and the publish panel to keep the refused change unpublished and its version pending.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function expectRefusedChangeUnpublished(page) {
  await reopenChanges(page);
  await expect(page.getByTestId("changed-files-header")).toContainText(
    "1 file",
  );
  await expect(page.getByTestId("changed-files-group-modified")).toContainText(
    /pages\/quotes\/\s*detail\.ts/,
  );
  await expect(page.getByText("Everything is published")).toHaveCount(0);
  await expect(page.getByTestId("publish-pending")).toContainText(
    "release/v3 is saved locally and has not reached origin",
  );
  const chip = page.getByRole("button", { name: "Publish", exact: true });
  await chip.click();
  await expect(page.getByTestId("popover-pending")).toContainText(
    "release/v3 is saved locally and has not reached origin",
  );
  await expect(page.getByTestId("popover-heading")).toHaveText("1 change");
  await expect(page.getByTestId("route-failure")).toContainText(
    "Nothing reached origin",
  );
  await expectLogContained(page.getByTestId("route-failure").locator(".."));
  await chip.click();
  await expect(page.getByTestId("popover-pending")).toBeHidden();
}

/**
 * Pulls origin's commits into the project, publishes again, and expects the new version on origin.
 *
 * @param {Page} page The owner's page
 * @param {Origin} paths The project's origin
 * @returns {Promise<void>}
 */
async function publishAfterPull(page, paths) {
  const { git, refObject } = await repository();
  await git(
    E2E_PROJECT,
    "pull",
    "--no-rebase",
    "--no-edit",
    "origin",
    WORK_BRANCH,
  );
  const head = await git(E2E_PROJECT, "rev-parse", "HEAD");
  await reopenChanges(page);
  await expect(page.getByTestId("publish-pending")).toContainText(
    "the next publish makes release/v4",
  );
  await publish(page, "Publish after the pull");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "v4 is published to Preview" }),
  ).toBeVisible();
  expect(await git(paths.origin, "rev-parse", "release/v4^{commit}")).toBe(
    head,
  );
  expect(await refObject(paths.origin, "refs/heads/env/preview")).toBe(head);
  expect(await refObject(paths.origin, `refs/heads/${WORK_BRANCH}`)).toBe(head);
  expect(await refObject(paths.origin, "refs/tags/release/v3")).toBeNull();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "publish-a-version",
    title: "the owner publishes the unpublished changes as a version",
    entryPoint:
      "/modules/antelope-cloud/changes, /modules/antelope-cloud/versions",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const { git, refObject } = await repository();
      const paths = newOrigin();

      await step(
        ctx,
        "prepare a project published once, then edited",
        async () => {
          await preparePublishedProject(paths);
          await signIn(tab);
        },
      );

      await step(
        ctx,
        "Unpublished changes lists each file with its line counts",
        async () => {
          await page.getByRole("link", { name: "Unpublished changes" }).click();
          await expect(page.getByTestId("changed-files-header")).toContainText(
            "3 files",
          );
          await expect(
            page.getByTestId("changed-files-group-added"),
          ).toContainText(/pages\/quotes\/\s*detail\.ts\s*\+3\s*−0/);
          await expect(
            page.getByTestId("changed-files-group-modified"),
          ).toContainText(/pages\/orders\/\s*list\.ts\s*\+1\s*−1/);
          await expect(
            page.getByTestId("changed-files-group-deleted"),
          ).toContainText(/pages\/legacy\/\s*rfq\.ts\s*\+0\s*−2/);
        },
      );

      await step(
        ctx,
        "publishing runs the four git steps and reaches origin",
        async () => {
          await page
            .getByRole("textbox", { name: "Version name" })
            .fill("v2 · Quote detail");
          await publish(page, "Add the quote detail page");
          const dialog = page.getByRole("dialog");
          await expect(dialog).toContainText("In your repository");
          await expect(
            dialog.getByRole("heading", { name: "v2 is published to Preview" }),
          ).toBeVisible();

          const head = await git(E2E_PROJECT, "rev-parse", "HEAD");
          expect(await git(E2E_PROJECT, "log", "-1", "--format=%s")).toBe(
            "Add the quote detail page",
          );
          expect(
            await refObject(paths.origin, `refs/heads/${WORK_BRANCH}`),
          ).toBe(head);
          expect(await refObject(paths.origin, "refs/heads/env/preview")).toBe(
            head,
          );
          expect(await git(paths.origin, "cat-file", "-t", "release/v2")).toBe(
            "tag",
          );
          expect(
            await git(paths.origin, "rev-parse", "release/v2^{commit}"),
          ).toBe(head);
          expect(
            await git(
              paths.origin,
              "tag",
              "-l",
              "--format=%(contents:subject)",
              "release/v2",
            ),
          ).toBe("v2 · Quote detail");
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
        },
      );

      await step(
        ctx,
        "Versions lists v2 above v1 and opens its detail",
        async () => {
          await page.getByRole("link", { name: "Versions" }).click();
          const rows = page.getByRole("row");
          await expect(rows.filter({ hasText: "release/v2" })).toContainText(
            "v2 · Quote detail",
          );
          await expect(rows.filter({ hasText: "release/v1" })).toContainText(
            "v1 · First version",
          );
          await rows.filter({ hasText: "release/v2" }).click();
          await expect(page).toHaveURL(
            /\/modules\/antelope-cloud\/version\/2$/,
          );
          await expect(page.getByTestId("changed-files-header")).toContainText(
            "3 files",
          );
          await expect(
            page.getByText("Add the quote detail page").first(),
          ).toBeVisible();
        },
      );

      await step(ctx, "a rejected push says nothing reached origin", () =>
        publishRefusedByOrigin(page, paths),
      );

      await step(
        ctx,
        "the refused change stays unpublished, its version saved locally",
        () => expectRefusedChangeUnpublished(page),
      );

      await step(
        ctx,
        "after pulling origin's commits, publishing again reaches origin",
        () => publishAfterPull(page, paths),
      );

      await step(ctx, "the navbar chip opens the publish panel", async () => {
        await page
          .getByRole("button", { name: "Publish", exact: true })
          .click();
        await expect(
          page.getByRole("link", { name: "Review and publish" }),
        ).toBeVisible();
      });
    },
  },
  {
    id: "publish-follows-cloud-to-live",
    title:
      "the owner sees the Redis the version adds, publishes it, and follows AntelopeJS Cloud to live without a reload",
    entryPoint: "/modules/antelope-cloud/changes, POST /__mock/deployments/*",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await startConnectedWithAProject(tab);
      await (
        await repository()
      ).writeFiles(E2E_PROJECT, {
        "pages/quotes.ts": "quotes\n",
      });

      await step(
        ctx,
        "the form says the version needs a Redis on Preview",
        async () => {
          await sidebarLink(page, "Unpublished changes").click();
          const note = page.getByTestId("publish-note");
          await expect(note).toContainText(
            "This version needs a dependency: Redis",
          );
          await expect(
            note.getByRole("link", { name: "Review plan" }),
          ).toHaveAttribute("href", /resources\?environment=preview$/);
        },
      );

      const dialog = await publishToPreview(page, "Add the quote page");
      await expect(
        dialog.getByRole("heading", { name: "Publishing" }),
      ).toBeVisible();

      await step(
        ctx,
        "the Cloud steps advance as the deployment moves",
        async () => {
          const deploymentId = await deployHead();
          await advance(deploymentId, "building");
          await expect(cloudStep(dialog, "build")).toHaveAttribute(
            "data-state",
            "running",
            LIVE_UPDATE,
          );
          await advance(deploymentId, "checking");
          await expect(cloudStep(dialog, "health")).toHaveAttribute(
            "data-state",
            "running",
            LIVE_UPDATE,
          );
          await advance(deploymentId, "switching");
          await advance(deploymentId, "succeeded");
          await expect(
            dialog.getByRole("heading", { name: "v1 is live on Preview" }),
          ).toBeVisible(LIVE_UPDATE);
          await expect(cloudStep(dialog, "switch")).toHaveAttribute(
            "data-state",
            "done",
          );
        },
      );
    },
  },
  {
    id: "publish-cloud-failure",
    title:
      "a deployment that fails on AntelopeJS Cloud says which step failed and what visitors still see",
    entryPoint: "/modules/antelope-cloud/changes, POST /__mock/deployments/*",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const { writeFiles } = await repository();
      await startConnectedWithAProject(tab);
      await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes\n" });
      const first = await publishToPreview(page, "Add the quote page");
      const live = await deployHead();
      await advance(live, "succeeded");
      await expect(
        first.getByRole("heading", { name: "v1 is live on Preview" }),
      ).toBeVisible(LIVE_UPDATE);
      await page.keyboard.press("Escape");

      await writeFiles(E2E_PROJECT, { "pages/quotes.ts": "quotes, v2\n" });
      const dialog = await publishToPreview(page, "Change the quote page");
      const failing = await deployHead(BUILD_FAILURE);
      await advance(failing, "building");
      await advance(failing, "failed");

      await step(
        ctx,
        "the dialog says which step failed and what visitors still see",
        async () => {
          await expect(
            dialog.getByRole("heading", { name: "v2 failed on Preview" }),
          ).toBeVisible(LIVE_UPDATE);
          const failure = dialog.getByTestId("route-cloud-failure");
          await expect(failure).toContainText(
            `Failed at the build: ${BUILD_FAILURE}`,
          );
          await expect(failure).toContainText(
            "Visitors still see v1 on Preview: AntelopeJS Cloud kept it serving.",
          );
          await expect(
            failure.getByRole("link", { name: "View deployment" }),
          ).toHaveAttribute("href", new RegExp(`/deployment/${failing}$`));
        },
      );
    },
  },
  ...targetJourneys,
];
