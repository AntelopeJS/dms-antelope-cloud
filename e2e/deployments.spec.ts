import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { MOCK_CLOUD_ORIGIN } from "./stack";
import {
  connectProject,
  ensureOwner,
  saveProof,
  signInAsOwner,
} from "./support";

const WEB = "svc-production-web";
const LIVE_UPDATE = { timeout: 15_000 };

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

async function mock(
  request: APIRequestContext,
  path: string,
  data: Record<string, string | boolean> = {},
): Promise<void> {
  const answer = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/${path}`, {
    data,
  });
  expect(answer.ok()).toBe(true);
}

/** The value a key-value row of the page shows for `label`. */
function valueOf(page: Page, label: string): Locator {
  return page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::*[1]");
}

/** A page's link in the module's sidebar. */
function sidebarLink(page: Page, name: string): Locator {
  return page
    .getByRole("navigation")
    .filter({ has: page.getByRole("link", { name: "Overview" }) })
    .getByRole("link", { name, exact: true });
}

/** The table row of deployment `name` on `environment`. */
function row(page: Page, environment: string, name: string): Locator {
  return page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: environment, exact: true }) })
    .filter({
      has: page.getByRole("cell", { name: new RegExp(`^${name}(\\s|$)`) }),
    });
}

test.afterEach(async ({ page }) => {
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

test("the owner follows a deployment live, rolls production back and reads its logs", async ({
  page,
  request,
}) => {
  const lines = page.getByTestId("log-line");

  await test.step("reset the mock cloud and connect the project", async () => {
    expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
      true,
    );
    await signInAsOwner(page);
    await connectProject(page, request);
    await expect(valueOf(page, "Project")).toContainText("acme-shop");
  });

  await test.step("Deployments lists every deployment of the project", async () => {
    await sidebarLink(page, "Deployments").click();
    await expect(row(page, "preview", "#5")).toContainText("Building");
    await expect(row(page, "production", "#4")).toContainText("Failed");
    await expect(row(page, "production", "#3")).toContainText("Live");
    await expect(row(page, "production", "#2")).toContainText("Superseded");
    await saveProof(page, "deployments-list");
  });

  await test.step("a deployment in progress goes live without a reload", async () => {
    await row(page, "preview", "#5").click();
    await expect(valueOf(page, "Build image")).toHaveText("In progress");
    await saveProof(page, "deployment-building");
    await mock(request, "deployments/advance", {
      deploymentId: "dep-preview-5",
      status: "checking",
    });
    await expect(valueOf(page, "Health check")).toHaveText(
      "In progress",
      LIVE_UPDATE,
    );
    await saveProof(page, "deployment-checking");
    await mock(request, "deployments/advance", {
      deploymentId: "dep-preview-5",
      status: "succeeded",
    });
    await expect(valueOf(page, "Live")).toHaveText("Done", LIVE_UPDATE);
    await expect(valueOf(page, "Status")).toHaveText("Live");
    await saveProof(page, "deployment-live");
  });

  await test.step("production goes back to its previous deployment", async () => {
    await sidebarLink(page, "Deployments").click();
    await row(page, "production", "#2").click();
    await expect(
      page.getByText("Roll production back to #2", { exact: true }),
    ).toBeVisible();
    await saveProof(page, "rollback-offer");
    await page.getByRole("button", { name: "Roll back" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Roll production back to #2?")).toBeVisible();
    await dialog.getByRole("button", { name: "Roll back" }).click();
    await expect(
      page.getByText("This environment already runs this deployment."),
    ).toBeVisible();
    await sidebarLink(page, "Deployments").click();
    await expect(row(page, "production", "#5")).toContainText("Live");
    await expect(row(page, "production", "#5")).toContainText("Rollback");
    await expect(row(page, "production", "#3")).toContainText("Superseded");
    await saveProof(page, "rollback-done");
  });

  await test.step("Logs streams the lines production prints", async () => {
    await page.goto("/modules/antelope-cloud/logs?environment=env-production");
    await expect(lines).toHaveCount(2);
    await mock(request, "deployments/log", {
      serviceId: WEB,
      level: "info",
      message: "GET /checkout 200",
    });
    await expect(lines).toHaveCount(3);
    await expect(page.getByTestId("log-live")).toBeVisible();
    await saveProof(page, "logs-live");
  });

  await test.step("a dropped stream says so, then replays the lines it missed once", async () => {
    await mock(request, "deployments/drop", { outage: true });
    await expect(page.getByText("Reconnecting…")).toBeVisible();
    await expect(
      page.getByText(/Missed lines will be replayed\./),
    ).toBeVisible();
    await mock(request, "deployments/log", {
      serviceId: WEB,
      level: "error",
      message: "Payment provider timed out",
    });
    await saveProof(page, "logs-reconnecting");
    await mock(request, "deployments/restore");
    await expect(
      lines.filter({ hasText: "Payment provider timed out" }),
    ).toHaveCount(1, LIVE_UPDATE);
    await expect(lines).toHaveCount(4);
    await expect(page.getByText("Reconnecting…")).toBeHidden();
    await saveProof(page, "logs-resumed");
  });

  await test.step("a search no line matches says so, and Clear filters brings the lines back", async () => {
    await page.getByRole("textbox", { name: "Search lines" }).fill("refund");
    await page
      .getByRole("group", { name: "Level" })
      .getByRole("button", { name: "Error" })
      .click();
    await expect(
      page.getByText('No lines match "refund" at Error.'),
    ).toBeVisible();
    await expect(lines).toHaveCount(0);
    await saveProof(page, "logs-no-match");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(lines).toHaveCount(4);
  });
});
