import { dashboardUrl, load } from "./support.mjs";

/**
 * @typedef {import("./support.mjs").Ctx} Ctx
 * @typedef {import("@playwright/test").Page} Page
 */

/** The web service of the mock project's Production, whose logs the Logs page streams. */
export const PRODUCTION_WEB = "svc-production-web";

/** The Logs page filtered to Production. */
export const PRODUCTION_LOGS =
  "/modules/antelope-cloud/logs?environment=env-production";

/**
 * Whether a request is the one that loads the Logs page's first lines, not a
 * catch-up after them.
 *
 * @param {URL} url The request's address
 * @returns {boolean} True for the first lines
 */
export function firstLogLines(url) {
  return (
    url.pathname.endsWith("/logs/stream") && !url.searchParams.has("after")
  );
}

/**
 * Opens the Logs page on Production and waits for its first stream.
 *
 * @param {Ctx} ctx The journey
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
export function openProductionLogs(ctx, page) {
  return load(
    page,
    () => page.goto(dashboardUrl(ctx, PRODUCTION_LOGS)),
    firstLogLines,
  );
}
