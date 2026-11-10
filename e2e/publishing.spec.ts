import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  commitAll,
  git,
  refObject,
  removeFile,
  tagRelease,
  writeFiles,
} from "../src/test/helpers/repository";
import { ensureOwner, saveProof, signIn } from "./session";
import { E2E_PROJECT } from "./stack";

const ROOT = dirname(E2E_PROJECT);
/**
 * A new origin path for each run: the backend reuses origin's refs per origin
 * URL for 30 s, which must not answer for the origin an earlier run left.
 */
const ORIGIN = join(ROOT, `origin-${randomUUID()}.git`);
const OTHER = join(ROOT, "other");
const BRANCH = "develop";

/**
 * A project published once as v1 to Preview, then edited: one file added,
 * one modified, one deleted.
 */
async function prepareProject(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(E2E_PROJECT, { recursive: true });
  await git(E2E_PROJECT, "init", "--quiet", `--initial-branch=${BRANCH}`);
  await git(ROOT, "init", "--quiet", "--bare", ORIGIN);
  await git(E2E_PROJECT, "remote", "add", "origin", ORIGIN);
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
    BRANCH,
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

/** Puts a commit on origin's work branch that the project does not have. */
async function advanceOrigin(): Promise<void> {
  await git(ROOT, "clone", "--quiet", "--branch", BRANCH, ORIGIN, OTHER);
  await writeFiles(OTHER, { "README.md": "Edited on another machine\n" });
  await commitAll(OTHER, "Edit on another machine");
  await git(OTHER, "push", "--quiet", "origin", BRANCH);
}

/** Opens Unpublished changes from another page, so that it reads the summary again. */
async function reopenChanges(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Versions" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/versions$/);
  await page.getByRole("link", { name: "Unpublished changes" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/changes$/);
}

async function publish(page: Page, message: string): Promise<void> {
  await page.getByRole("textbox", { name: "Commit message" }).fill(message);
  await page.getByRole("radio", { name: "env/preview" }).check();
  await page.getByRole("button", { name: "Publish to Preview" }).click();
}

/**
 * Expects the log box of a failed publish to end where the failure alert
 * above it ends, and to scroll its long and many lines within itself.
 */
async function expectLogContained(scope: Locator): Promise<void> {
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

/** Publishes after origin's branch moved ahead, and expects the push refused with nothing on origin. */
async function publishRefusedByOrigin(page: Page): Promise<void> {
  await advanceOrigin();
  await writeFiles(E2E_PROJECT, {
    "pages/quotes/detail.ts": "export const quote = 2;\n",
  });
  const originBranch = await refObject(ORIGIN, `refs/heads/${BRANCH}`);
  await page.getByRole("link", { name: "Unpublished changes" }).click();
  await publish(page, "Change the quote detail");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Publish failed" }),
  ).toBeVisible();
  await expect(dialog).toContainText(
    `origin has commits on ${BRANCH} that this copy does not have. Pull them, then publish again.`,
  );
  await expect(dialog).toContainText("Nothing reached origin");
  await expect(dialog).toContainText("Your version is saved locally");
  await expect(dialog.getByTestId("route-log")).toContainText(
    "[rejected] (fetch first)",
  );
  await expectLogContained(dialog);
  await saveProof(page, "publish-failed");
  expect(await refObject(ORIGIN, `refs/heads/${BRANCH}`)).toBe(originBranch);
  expect(await refObject(ORIGIN, "refs/tags/release/v3")).toBeNull();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** Expects the Changes page and the publish panel to keep the refused change unpublished and its version pending. */
async function expectRefusedChangeUnpublished(page: Page): Promise<void> {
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
  await saveProof(page, "changes-pending");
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
  await saveProof(page, "chip-panel-failed");
  await chip.click();
  await expect(page.getByTestId("popover-pending")).toBeHidden();
}

/** Pulls origin's commits into the project, publishes again, and expects the new version on origin. */
async function publishAfterPull(page: Page): Promise<void> {
  await git(E2E_PROJECT, "pull", "--no-rebase", "--no-edit", "origin", BRANCH);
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
  await saveProof(page, "publish-after-pull");
  expect(await git(ORIGIN, "rev-parse", "release/v4^{commit}")).toBe(head);
  expect(await refObject(ORIGIN, "refs/heads/env/preview")).toBe(head);
  expect(await refObject(ORIGIN, `refs/heads/${BRANCH}`)).toBe(head);
  expect(await refObject(ORIGIN, "refs/tags/release/v3")).toBeNull();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("the owner publishes the unpublished changes as a version", async ({
  page,
  request,
}) => {
  await test.step("prepare a project published once, then edited", async () => {
    await prepareProject();
    await ensureOwner(request);
    await signIn(page);
  });

  await test.step("Unpublished changes lists each file with its line counts", async () => {
    await page.getByRole("link", { name: "Unpublished changes" }).click();
    await expect(page.getByTestId("changed-files-header")).toContainText(
      "3 files",
    );
    await expect(page.getByTestId("changed-files-group-added")).toContainText(
      /pages\/quotes\/\s*detail\.ts\s*\+3\s*−0/,
    );
    await expect(
      page.getByTestId("changed-files-group-modified"),
    ).toContainText(/pages\/orders\/\s*list\.ts\s*\+1\s*−1/);
    await expect(page.getByTestId("changed-files-group-deleted")).toContainText(
      /pages\/legacy\/\s*rfq\.ts\s*\+0\s*−2/,
    );
    await saveProof(page, "changes");
  });

  await test.step("publishing runs the four git steps and reaches origin", async () => {
    await page
      .getByRole("textbox", { name: "Version name" })
      .fill("v2 · Quote detail");
    await publish(page, "Add the quote detail page");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("In your repository");
    await expect(
      dialog.getByRole("heading", { name: "v2 is published to Preview" }),
    ).toBeVisible();
    await saveProof(page, "publish-succeeded");

    const head = await git(E2E_PROJECT, "rev-parse", "HEAD");
    expect(await git(E2E_PROJECT, "log", "-1", "--format=%s")).toBe(
      "Add the quote detail page",
    );
    expect(await refObject(ORIGIN, `refs/heads/${BRANCH}`)).toBe(head);
    expect(await refObject(ORIGIN, "refs/heads/env/preview")).toBe(head);
    expect(await git(ORIGIN, "cat-file", "-t", "release/v2")).toBe("tag");
    expect(await git(ORIGIN, "rev-parse", "release/v2^{commit}")).toBe(head);
    expect(
      await git(
        ORIGIN,
        "tag",
        "-l",
        "--format=%(contents:subject)",
        "release/v2",
      ),
    ).toBe("v2 · Quote detail");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  await test.step("Versions lists v2 above v1 and opens its detail", async () => {
    await page.getByRole("link", { name: "Versions" }).click();
    const rows = page.getByRole("row");
    await expect(rows.filter({ hasText: "release/v2" })).toContainText(
      "v2 · Quote detail",
    );
    await expect(rows.filter({ hasText: "release/v1" })).toContainText(
      "v1 · First version",
    );
    await saveProof(page, "versions");
    await rows.filter({ hasText: "release/v2" }).click();
    await expect(page).toHaveURL(/\/modules\/antelope-cloud\/version\/2$/);
    await expect(page.getByTestId("changed-files-header")).toContainText(
      "3 files",
    );
    await expect(
      page.getByText("Add the quote detail page").first(),
    ).toBeVisible();
    await saveProof(page, "version-detail");
  });

  await test.step("a rejected push says nothing reached origin", () =>
    publishRefusedByOrigin(page));

  await test.step("the refused change stays unpublished, its version saved locally", () =>
    expectRefusedChangeUnpublished(page));

  await test.step("after pulling origin's commits, publishing again reaches origin", () =>
    publishAfterPull(page));

  await test.step("the navbar chip opens the publish panel", async () => {
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(
      page.getByRole("link", { name: "Review and publish" }),
    ).toBeVisible();
    await saveProof(page, "chip-panel");
  });
});
