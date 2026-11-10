import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { API_ORIGIN, MOCK_CLOUD_ORIGIN, SETUP_TOKEN } from "./stack";

const OWNER = {
  firstName: "Test",
  lastName: "Owner",
  email: "owner@test.local",
  password: "TestPassw0rd!",
};

const SIDEBAR: [string, string[]][] = [
  ["Release", ["Overview", "Unpublished changes", "Versions"]],
  ["Environments", ["Environments", "Deployments"]],
  ["Antelope Cloud", ["Resources", "Variables", "Logs", "Connection"]],
  ["Onboarding", ["First-run setup"]],
  ["Shell", ["Shell integrations"]],
];

const MOCK_HOST = new URL(MOCK_CLOUD_ORIGIN).host;

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  const registration = await request.post(
    `${API_ORIGIN}/api/onboarding/register`,
    { data: { ...OWNER, setupToken: SETUP_TOKEN } },
  );
  expect(registration.ok()).toBe(true);
  await request.dispose();
});

/** Saves a screenshot when `E2E_PROOF_DIR` names a folder for them. */
async function saveProof(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_PROOF_DIR;
  if (folder) {
    await page.screenshot({
      path: join(folder, `${name}.png`),
      fullPage: true,
    });
  }
}

/** The value a key-value row of the page shows for `label`. */
function valueOf(page: Page, label: string): Locator {
  return page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::*[1]");
}

/** Signs the owner in through the dashboard, which lands on the module. */
async function signInAsOwner(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Email address" }).fill(OWNER.email);
  await page.getByRole("textbox", { name: "Password" }).fill(OWNER.password);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/);
}

test("the owner browses the module and sees the cloud API status", async ({
  page,
  request,
}) => {
  await test.step("reset the mock cloud", async () => {
    expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
      true,
    );
  });

  await test.step("sign in through the dashboard", async () => {
    await signInAsOwner(page);
  });

  await test.step("the sidebar lists the module's groups and pages", async () => {
    await expect(
      page.getByText("Antelope Cloud", { exact: true }).first(),
    ).toBeVisible();
    const groups = page
      .getByRole("navigation")
      .filter({ has: page.getByRole("link", { name: "Overview" }) })
      .getByRole("list");
    await expect(groups).toHaveCount(SIDEBAR.length);
    for (const [index, [label, pages]] of SIDEBAR.entries()) {
      const group = groups.nth(index);
      await expect(group.getByRole("listitem").first()).toHaveText(label);
      await expect(group.getByRole("link")).toHaveText(pages);
    }
  });

  await test.step("a page not built yet says what it will hold", async () => {
    await page.getByRole("link", { name: "Versions" }).click();
    await expect(
      page.getByRole("heading", { name: "Versions", level: 1 }),
    ).toBeVisible();
    const emptyState = page.getByRole("status");
    await expect(emptyState).toContainText("Coming soon");
    await expect(emptyState).toContainText(
      "Every published version of the project",
    );
    await saveProof(page, "stub-versions");
  });

  await test.step("Connection shows the mock API online", async () => {
    await page.getByRole("link", { name: "Connection" }).click();
    await expect(page.getByRole("term")).toHaveText([
      "API host",
      "Status",
      "Revision",
    ]);
    await expect(page.getByRole("definition")).toHaveText([
      MOCK_HOST,
      "Online",
      "mock-revision",
    ]);
    const recorded = await request.get(`${MOCK_CLOUD_ORIGIN}/__mock/requests`);
    expect(await recorded.json()).toEqual({
      requests: ["GET /api/cloud/health"],
    });
    await saveProof(page, "connection-online");
  });

  await test.step("Connection shows the API unreachable once it fails", async () => {
    const failing = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/health`, {
      data: { kind: "error", status: 503 },
    });
    expect(failing.ok()).toBe(true);
    await page.reload();
    const status = page.getByRole("definition").nth(1);
    await expect(status).toContainText("Unreachable");
    await expect(status).toContainText("HTTP 503");
    await saveProof(page, "connection-unreachable");
  });
});

test("the owner connects the workspace to Antelope Cloud, chooses its project, then disconnects", async ({
  page,
  request,
}) => {
  const decide = async (decision: string) => {
    const answer = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/device`, {
      data: { decision },
    });
    expect(answer.ok()).toBe(true);
  };

  await test.step("reset the mock cloud and sign in", async () => {
    expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
      true,
    );
    await signInAsOwner(page);
    await page.getByRole("link", { name: "Connection" }).click();
  });

  await test.step("Connection says the workspace is not connected", async () => {
    await expect(
      page.getByText("Not connected to Antelope Cloud"),
    ).toBeVisible();
    await expect(
      page.getByText("Not connected", { exact: true }),
    ).toBeVisible();
    await saveProof(page, "connection-not-connected");
  });

  await test.step("Connect shows the code and the link to confirm it", async () => {
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(page.getByText("Waiting for approval")).toBeVisible();
    await expect(page.getByText("MOCK-CODE")).toBeVisible();
    await expect(
      page.getByRole("link", { name: `Open ${MOCK_HOST}/cloud/device` }),
    ).toHaveAttribute(
      "href",
      `${MOCK_CLOUD_ORIGIN}/cloud/device?user_code=MOCK-CODE`,
    );
    await saveProof(page, "connection-code");
  });

  await test.step("an approval shows the workspace without a reload", async () => {
    await decide("approve");
    await expect(
      page.getByText("Choose the project this DMS publishes"),
    ).toBeVisible();
    await expect(valueOf(page, "Workspace")).toContainText("Acme");
    await expect(valueOf(page, "Connected by")).toHaveText("Test Owner");
    await expect(valueOf(page, "Project")).toHaveText("Not chosen");
    await saveProof(page, "connection-signed-in");
  });

  await test.step("the owner chooses the project", async () => {
    await page.getByRole("button", { name: "Choose project" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Choose the project")).toBeVisible();
    await dialog.getByRole("combobox").click();
    await page.getByRole("option", { name: "acme-shop" }).click();
    await dialog.getByRole("button", { name: "Use this project" }).click();
    await expect(valueOf(page, "Project")).toContainText("acme-shop");
    await expect(valueOf(page, "Project")).toContainText(
      "2 environments · 3 services",
    );
    await expect(valueOf(page, "Region")).toContainText("eu-central");
    await expect(
      valueOf(page, "Remote").getByRole("link", {
        name: "AntelopeJS/dms-antelope-cloud",
      }),
    ).toHaveAttribute(
      "href",
      "https://github.com/AntelopeJS/dms-antelope-cloud",
    );
    await saveProof(page, "connection-project");
  });

  await test.step("Disconnect forgets the project and keeps the sign-in", async () => {
    await page.getByRole("button", { name: "Disconnect" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Disconnect this project?")).toBeVisible();
    await dialog.getByRole("button", { name: "Disconnect" }).click();
    await expect(valueOf(page, "Project")).toHaveText("Not chosen");
    await expect(valueOf(page, "Workspace")).toContainText("Acme");
    await expect(
      page.getByText("Choose the project this DMS publishes"),
    ).toBeVisible();
    await saveProof(page, "connection-disconnected");
  });

  await test.step("a project refused for a revoked sign-in says why and offers to sign in again", async () => {
    await page.getByRole("button", { name: "Choose project" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox").click();
    await page.getByRole("option", { name: "acme-shop" }).click();
    const revoke = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/revoke`);
    expect(revoke.ok()).toBe(true);
    await dialog.getByRole("button", { name: "Use this project" }).click();
    await expect(
      page.getByText(
        "Antelope Cloud refused the stored sign-in. Sign in again.",
      ),
    ).toBeVisible();
    await saveProof(page, "connection-revoked-refusal");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText("Your Antelope Cloud sign-in was revoked"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Sign in again" }),
    ).toBeVisible();
    await saveProof(page, "connection-revoked-banner");
  });

  await test.step("Sign out returns to the not-connected state", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Sign out of Antelope Cloud?")).toBeVisible();
    await dialog.getByRole("button", { name: "Sign out" }).click();
    await expect(
      page.getByText("Not connected to Antelope Cloud"),
    ).toBeVisible();
    await expect(valueOf(page, "Connected by")).toBeHidden();
    await saveProof(page, "connection-signed-out");
  });
});
