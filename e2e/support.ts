import { join } from "node:path";
import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { API_ORIGIN, MOCK_CLOUD_ORIGIN, SETUP_TOKEN } from "./stack";

/** The owner the e2e run registers and signs in as. */
const OWNER = {
  firstName: "Test",
  lastName: "Owner",
  email: "owner@test.local",
  password: "TestPassw0rd!",
};

/**
 * Registers the owner, unless an earlier spec of the run did, and checks the
 * owner can sign in either way.
 */
export async function ensureOwner(request: APIRequestContext): Promise<void> {
  await request.post(`${API_ORIGIN}/api/onboarding/register`, {
    data: { ...OWNER, setupToken: SETUP_TOKEN },
  });
  const login = await request.post(`${API_ORIGIN}/api/auth/login`, {
    data: { email: OWNER.email, password: OWNER.password },
    headers: { "x-antelopejs-namespace": "default" },
  });
  expect(login.ok()).toBe(true);
}

/** Saves a screenshot when `E2E_PROOF_DIR` names a folder for them. */
export async function saveProof(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_PROOF_DIR;
  if (folder) {
    await page.screenshot({
      path: join(folder, `${name}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
}

/** Signs the owner in through the dashboard, which lands on the module. */
export async function signInAsOwner(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Email address" }).fill(OWNER.email);
  await page.getByRole("textbox", { name: "Password" }).fill(OWNER.password);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/);
}

/**
 * Posts a control order to the mock cloud and checks it took it. `order` is
 * the JSON text of the control's body, none for a control that takes none.
 */
export async function orderMock(
  request: APIRequestContext,
  control: string,
  order?: string,
): Promise<void> {
  const answer = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/${control}`, {
    data: order,
    headers: { "content-type": "application/json" },
  });
  expect(answer.ok()).toBe(true);
}

/**
 * Connects the workspace to the mock cloud and chooses its project, through
 * the Connection page, as the signed-in owner.
 */
export async function connectProject(
  page: Page,
  request: APIRequestContext,
): Promise<void> {
  await page.getByRole("link", { name: "Connection" }).click();
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("MOCK-CODE")).toBeVisible();
  await orderMock(request, "device", JSON.stringify({ decision: "approve" }));
  await page.getByRole("button", { name: "Choose project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "acme-shop" }).click();
  await dialog.getByRole("button", { name: "Use this project" }).click();
  await expect(dialog).toBeHidden();
}
