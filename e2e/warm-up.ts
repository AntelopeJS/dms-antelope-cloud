import {
  chromium,
  expect,
  type FullConfig,
  type Page,
  request as newRequest,
} from "@playwright/test";
import { MOCK_CLOUD_ORIGIN } from "./stack";
import {
  connectProject,
  ensureOwner,
  sidebarLink,
  signInAsOwner,
} from "./support";

/** How long the page must fetch no new resource to count as compiled. */
const QUIET_MS = 1_000;
const COMPILE_TIMEOUT = { timeout: 60_000 };

/** The names of the module's sidebar links, in sidebar order. */
async function sidebarPages(page: Page): Promise<string[]> {
  return page
    .getByRole("navigation")
    .filter({ has: page.getByRole("link", { name: "Overview" }) })
    .getByRole("link")
    .allInnerTexts();
}

/** Resolves once the page has fetched no new resource for `QUIET_MS`. */
async function settled(page: Page): Promise<void> {
  let seen = -1;
  await expect
    .poll(
      async () => {
        const count = await page.evaluate(
          () => performance.getEntriesByType("resource").length,
        );
        const quiet = count === seen;
        seen = count;
        return quiet;
      },
      { ...COMPILE_TIMEOUT, intervals: [QUIET_MS] },
    )
    .toBe(true);
}

/**
 * Opens every page of the module once, connected to the mock project, so the
 * dev server compiles each page's components before the first spec runs and
 * no spec's first visit waits on a cold compile. Leaves the workspace signed
 * out and the mock reset, as a fresh run starts.
 */
export default async function warmUp(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL });
  const request = await newRequest.newContext();
  await ensureOwner(request);
  expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
    true,
  );
  await signInAsOwner(page);
  await connectProject(page, request);
  for (const name of await sidebarPages(page)) {
    await sidebarLink(page, name).click();
    await settled(page);
  }
  await sidebarLink(page, "Connection").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(
    page.getByRole("button", { name: "Connect", exact: true }),
  ).toBeVisible(COMPILE_TIMEOUT);
  expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
    true,
  );
  await request.dispose();
  await browser.close();
}
