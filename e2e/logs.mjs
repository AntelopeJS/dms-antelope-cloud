/** The web service of the mock project's Production, whose logs the Logs page streams. */
export const PRODUCTION_WEB = "svc-production-web";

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
