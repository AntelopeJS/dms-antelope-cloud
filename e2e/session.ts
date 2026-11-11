import { join } from "node:path";
import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { z } from "zod";
import { API_ORIGIN, SETUP_TOKEN } from "./stack";

/** The platform owner every spec signs in as. */
export const OWNER = {
  firstName: "Test",
  lastName: "Owner",
  email: "owner@test.local",
  password: "TestPassw0rd!",
};

const onboardingSchema = z.object({ has_onboarded: z.boolean() });

/** Saves a screenshot when `E2E_PROOF_DIR` names a folder for them. */
export async function saveProof(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_PROOF_DIR;
  if (folder) {
    await page.screenshot({
      path: join(folder, `${name}.png`),
      fullPage: true,
    });
  }
}

/** Creates the platform owner unless an earlier test of the run did. */
export async function ensureOwner(request: APIRequestContext): Promise<void> {
  const informations = await request.get(
    `${API_ORIGIN}/api/onboarding/informations`,
  );
  expect(informations.ok()).toBe(true);
  const { has_onboarded: hasOnboarded } = onboardingSchema.parse(
    await informations.json(),
  );
  if (hasOnboarded) return;
  const registration = await request.post(
    `${API_ORIGIN}/api/onboarding/register`,
    { data: { ...OWNER, setupToken: SETUP_TOKEN } },
  );
  expect(registration.ok()).toBe(true);
}

/** Signs the owner in through the dashboard, which opens the module's overview. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("textbox", { name: "Email address" }).fill(OWNER.email);
  await page.getByRole("textbox", { name: "Password" }).fill(OWNER.password);
  await page.getByRole("button", { name: "Login" }).click();
  await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/);
}

/** The value a key-value row of the page shows for `label`. */
export function valueOf(page: Page, label: string): Locator {
  return page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::*[1]");
}
