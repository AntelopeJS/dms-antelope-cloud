import { stripVTControlCharacters } from "node:util";
import { expect } from "@playwright/test";
import { z } from "zod";
import { MOCK_CLOUD_ORIGIN } from "./stack.mjs";

/**
 * @typedef {import("@antelopejs/dms/e2e").Ctx} Ctx
 * @typedef {import("@antelopejs/dms/e2e").Tab} Tab
 * @typedef {import("@antelopejs/dms/e2e").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 * @typedef {import("@playwright/test").Locator} Locator
 */

const POLL_MS = 200;
const CONNECT_TIMEOUT_MS = 10_000;
const MODULE_PAGES = "/dms/pages/modules/antelope-cloud";
const requestsSchema = z.object({ requests: z.array(z.string()) });
const connectionStateSchema = z.object({ connected: z.boolean() });

/**
 * The backend tests' repository helpers, loaded on first use, from the
 * TypeScript source Playwright compiles.
 *
 * @returns {Promise<typeof import("../src/test/helpers/repository.ts")>} The helpers
 */
export function repository() {
  return import("../src/test/helpers/repository.ts");
}

/**
 * The token and the project of a Cloud development environment as the mock
 * cloud limits them to each other, loaded on first use, from the TypeScript
 * source Playwright compiles.
 *
 * @returns {Promise<typeof import("../src/test/mock-cloud-managed.ts")>} The mock's managed token and project
 */
export function managedMock() {
  return import("../src/test/mock-cloud-managed.ts");
}

/**
 * Runs `body` on a backend started again with `variables` in its environment,
 * as a Cloud development environment starts it, then starts the backend again
 * without them, whether `body` passed or not, so that later journeys keep the
 * module as the playground configures it.
 *
 * @param {Ctx} ctx The journey
 * @param {Record<string, string>} variables What the backend's environment gains
 * @param {() => Promise<void>} body What the journey does on that backend
 * @returns {Promise<void>}
 */
export async function withBackendEnvironment(ctx, variables, body) {
  const before = Object.fromEntries(
    Object.keys(variables).map((name) => [name, process.env[name]]),
  );
  try {
    Object.assign(process.env, variables);
    await ctx.restartBackend();
    await body();
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    await ctx.restartBackend();
  }
}

/**
 * Runs one step of a journey with Playwright's assertions and records it as
 * a critical check named `label`, with a screenshot of the owner's page: a
 * failed assertion fails the check with its message and ends the journey.
 *
 * @param {Ctx} ctx The journey
 * @param {string} label What the step shows
 * @param {() => Promise<unknown>} body The step
 * @returns {Promise<void>}
 */
export async function step(ctx, label, body) {
  const check = await body().then(
    () => ({ name: label, pass: true, detail: "" }),
    (/** @type {unknown} */ error) => ({
      name: label,
      pass: false,
      detail: stripVTControlCharacters(
        error instanceof Error ? error.message : String(error),
      ),
    }),
  );
  await ctx.verify(label, [check], { critical: true });
}

/**
 * The owner's tab, whose page every later step screenshots.
 *
 * @param {Ctx} ctx The journey
 * @returns {Promise<Tab>} The tab
 */
export async function ownerTab(ctx) {
  const tab = await ctx.tab("admin", "owner");
  ctx.lastTab = tab;
  return tab;
}

/**
 * @param {Ctx} ctx The journey
 * @param {string} path The path, such as `/modules/antelope-cloud/logs`
 * @returns {string} The address
 */
export function dashboardUrl(ctx, path) {
  return new URL(path, ctx.state.webUrl).href;
}

/**
 * Signs the owner in through the dashboard, which lands on the module.
 *
 * @param {Tab} tab The owner's tab
 * @returns {Promise<void>}
 */
export async function signIn(tab) {
  await tab.signIn("admin");
  await expect(tab.page).toHaveURL(/\/modules\/antelope-cloud\/overview$/);
}

/**
 * @param {Ctx} ctx The journey
 * @returns {string} Its first and last name
 */
export function ownerName(ctx) {
  const { firstName, lastName } = ctx.adminCredentials();
  return `${firstName} ${lastName}`;
}

/**
 * A page's link in the module's sidebar, matched by its exact name, so a link
 * in the page body such as the Overview's "Open Connection" never matches.
 *
 * @param {Page} page The page
 * @param {string} name The link's name
 * @returns {Locator} The link
 */
export function sidebarLink(page, name) {
  return page
    .getByRole("navigation")
    .filter({ has: page.getByRole("link", { name: "Overview" }) })
    .getByRole("link", { name, exact: true });
}

/**
 * The value a key-value row of the page shows for `label`.
 *
 * @param {Page} page The page
 * @param {string} label The row's label
 * @returns {Locator} Its value
 */
export function valueOf(page, label) {
  return page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::*[1]");
}

/**
 * Posts an order to a control route of the mock cloud, expects it taken,
 * and answers its JSON body.
 *
 * @param {string} control The control, such as `reset` or `deployments/advance`
 * @param {unknown} [order] The order, none for a control that takes none
 * @returns {Promise<unknown>} The control's answer
 */
export async function mock(control, order) {
  const answer = await fetch(`${MOCK_CLOUD_ORIGIN}/__mock/${control}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: order === undefined ? undefined : JSON.stringify(order),
  });
  expect(answer.ok, `POST /__mock/${control}`).toBe(true);
  const text = await answer.text();
  return text === "" ? null : JSON.parse(text);
}

/**
 * What a read-only control route of the mock cloud answers.
 *
 * @param {string} control The control, such as `requests` or `variables`
 * @returns {Promise<unknown>} Its JSON body
 */
export async function mockState(control) {
  const answer = await fetch(`${MOCK_CLOUD_ORIGIN}/__mock/${control}`);
  expect(answer.ok, `GET /__mock/${control}`).toBe(true);
  return answer.json();
}

/**
 * The requests the mock cloud received since its last reset, as
 * `GET /__mock/requests` lists them.
 *
 * @returns {Promise<string[]>} One `METHOD /path` line per request
 */
export async function mockRequests() {
  return requestsSchema.parse(await mockState("requests")).requests;
}

/**
 * Calls a route of one of the module's pages as the owner, through the DMS
 * API, for a state a journey does not set through the dashboard, and
 * expects a 2xx answer.
 *
 * @param {Ctx} ctx The journey
 * @param {"GET" | "POST"} method The method
 * @param {string} route The page and route, such as `connection/connect`
 * @param {unknown} [body] The body of a POST
 * @returns {Promise<unknown>} The answer's body
 */
export async function moduleRoute(ctx, method, route, body) {
  const answer = await ctx.api(`${method} ${route}`, {
    method,
    path: `${MODULE_PAGES}/${route}`,
    body: method === "POST" ? (body ?? {}) : undefined,
  });
  expect(answer.status, `${method} ${route}`).toBeGreaterThanOrEqual(200);
  expect(answer.status, `${method} ${route}`).toBeLessThan(300);
  return answer.body;
}

/**
 * Signs the workspace in to the mock cloud and chooses `projectId`, through
 * the module's routes.
 *
 * @param {Ctx} ctx The journey
 * @param {string} projectId The project
 * @returns {Promise<void>}
 */
export async function connectThroughApi(ctx, projectId) {
  await moduleRoute(ctx, "POST", "connection/connect");
  await mock("device", { decision: "approve" });
  await expect
    .poll(
      async () => {
        const state = await moduleRoute(ctx, "GET", "connection/state");
        return connectionStateSchema.parse(state).connected;
      },
      { intervals: [POLL_MS], timeout: CONNECT_TIMEOUT_MS },
    )
    .toBe(true);
  await moduleRoute(ctx, "POST", "connection/project", { projectId });
}

/**
 * Connects the workspace to the mock cloud and chooses its project, through
 * the Connection page, as the signed-in owner.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
export async function connectThroughDashboard(page) {
  await sidebarLink(page, "Connection").click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await mock("device", { decision: "approve" });
  await page.getByRole("button", { name: "Choose project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "acme-shop" }).click();
  await dialog.getByRole("button", { name: "Use this project" }).click();
  await expect(dialog).toBeHidden();
}

/**
 * @param {Page} page The page
 * @param {string} environment The environment's name
 * @param {string} name The deployment's number, such as `#3`
 * @returns {Locator} The row
 */
export function deploymentRow(page, environment, name) {
  return page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: environment, exact: true }) })
    .filter({
      has: page.getByRole("cell", { name: new RegExp(`^${name}(\\s|$)`) }),
    });
}

/**
 * Runs `open` and resolves once the page answers the request `loads` matches,
 * so a slow page load waits on the page instead of an assertion's timeout.
 *
 * @param {Page} page The page
 * @param {() => Promise<unknown>} open What loads the page
 * @param {(url: URL) => boolean} loads Whether a request is the awaited one
 * @returns {Promise<void>}
 */
export async function load(page, open, loads) {
  const answered = page.waitForResponse((answer) =>
    loads(new URL(answer.url())),
  );
  await open();
  expect((await answered).ok()).toBe(true);
}

/**
 * Opens Deployments from the sidebar and waits for its table, not a tab's
 * count.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
export async function openDeployments(page) {
  await load(
    page,
    () => sidebarLink(page, "Deployments").click(),
    (url) => url.pathname.endsWith("/deployments/list") && url.search === "",
  );
}

/**
 * Plans a new project in the first-run setup, from Connect to the plan.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
export async function planAcmeBlog(page) {
  await page.getByRole("link", { name: "Start the first-run setup" }).click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await mock("device", { decision: "approve" });
  await page.getByRole("button", { name: "Create a project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Project name" }).fill("acme-blog");
  await dialog.getByRole("button", { name: "Plan this project" }).click();
  await expect(page.getByText("Review the plan, then apply it")).toBeVisible();
}

/**
 * Applies the plan from the button of First-run setup's banner named `label`,
 * and lands on the Overview.
 *
 * @param {Page} page The owner's page
 * @param {string} [label] The banner's button
 * @returns {Promise<void>}
 */
export async function applyFrom(page, label = "Apply plan") {
  await page.getByRole("button", { name: label }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Apply the plan?")).toBeVisible();
  await dialog.getByRole("button", { name: "Apply plan" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
}
