import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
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

test("the owner browses the module and sees the cloud API status", async ({
  page,
  request,
}) => {
  await test.step("create the owner and reset the mock cloud", async () => {
    const registration = await request.post(
      `${API_ORIGIN}/api/onboarding/register`,
      { data: { ...OWNER, setupToken: SETUP_TOKEN } },
    );
    expect(registration.ok()).toBe(true);
    expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
      true,
    );
  });

  await test.step("sign in through the dashboard", async () => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("textbox", { name: "Email address" })
      .fill(OWNER.email);
    await page.getByRole("textbox", { name: "Password" }).fill(OWNER.password);
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/);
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
