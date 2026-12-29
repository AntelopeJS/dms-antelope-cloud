import { expect } from "@playwright/test";

/**
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("../src/test/helpers/repository.js").PipelineCommits} PipelineCommits
 */

/** The project the mock cloud's workspace holds. */
export const PROJECT = "prj-acme-shop";
export const PRODUCTION_BRANCH = "env/production";
/** The commit the mock's Production serves before a journey deploys anything. */
export const PRODUCTION_COMMIT = "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3";

/** Production serving #2, with the app as its only service. */
export const PRODUCTION_ONLY = {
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

/** The viewport that shows the pipeline pages whole. */
export const TALL_VIEWPORT = { width: 1280, height: 1400 };

/**
 * Production as `POST /__mock/environments` takes it.
 *
 * @param {string} commit The commit it serves as #2
 * @param {string | null} branch The branch it tracks, `null` for none
 * @returns {Record<string, unknown>} The environment
 */
export function production(commit, branch) {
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

/**
 * Preview as `POST /__mock/environments` takes it.
 *
 * @param {string} commit The commit it serves as #6
 * @returns {Record<string, unknown>} The environment
 */
export function preview(commit) {
  return {
    id: "env-preview",
    name: "preview",
    branch: "env/preview",
    url: "https://acme-shop-preview.example.test",
    serving: { number: 6, commit },
  };
}

/**
 * Preview, Staging and Production serving the commits of a pipeline.
 *
 * @param {PipelineCommits} commits What each stage serves
 * @returns {{ projectId: string, environments: Record<string, unknown>[] }} The order of `POST /__mock/environments`
 */
export function pipeline(commits) {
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

/**
 * The short form of a commit the pages show.
 *
 * @param {string} commit The commit
 * @returns {string} Its first seven characters
 */
export function short(commit) {
  return commit.slice(0, 7);
}

/**
 * Opens a page from its sidebar link and waits for its heading.
 *
 * @param {Page} page The owner's page
 * @param {string} label The page's name
 * @returns {Promise<void>}
 */
export async function openPage(page, label) {
  await page.getByRole("link", { name: label, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: label, level: 1 }),
  ).toBeVisible();
}

/**
 * @param {Page} page The page
 * @param {string} branch The branch
 * @returns {import("@playwright/test").Locator} The row
 */
export function environmentRow(page, branch) {
  return page.getByRole("row").filter({ hasText: branch });
}
