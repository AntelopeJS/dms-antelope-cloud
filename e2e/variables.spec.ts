import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { MOCK_CLOUD_ORIGIN } from "./stack";
import {
  connectProject,
  ensureOwner,
  saveProof,
  signInAsOwner,
} from "./support";

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

const OVERVIEW = "/modules/antelope-cloud/overview";

/** Signs the workspace out when an earlier spec left it signed in, then returns to the overview. */
async function signOutIfConnected(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Connection" }).click();
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(
    page.getByRole("button", { name: "Connect", exact: true }).or(signOut),
  ).toBeVisible();
  if (await signOut.isVisible()) {
    await signOut.click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Sign out" })
      .click();
    await expect(
      page.getByRole("button", { name: "Connect", exact: true }),
    ).toBeVisible();
  }
  await page.goto(OVERVIEW);
}

const PLAYGROUND_HARDCODED = [
  "modules.antelope-cloud.config.secretKey",
  "modules.dms.config.auth.jwtSecret",
  "modules.auth-jwt.config.secret",
];

const storedVariablesSchema = z.object({
  variables: z.array(
    z.object({
      serviceId: z.string(),
      key: z.string(),
      value: z.string().optional(),
    }),
  ),
});

test("the owner reads each environment's variables and replaces a secret it never sees again", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const secret = `sk_live_e2e_${randomUUID()}`;
  const bodies: Promise<string>[] = [];
  const messages: string[] = [];
  page.on("requestfinished", (finished) => {
    bodies.push(
      finished
        .response()
        .then((response) => response?.text() ?? "")
        .catch(() => ""),
    );
  });
  page.on("console", (message) => {
    messages.push(message.text());
  });

  await test.step("reset the mock cloud and connect acme-shop", async () => {
    expect((await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/reset`)).ok()).toBe(
      true,
    );
    await signInAsOwner(page);
    await signOutIfConnected(page);
    await connectProject(page, request);
  });

  await test.step("Variables warns about the playground's hardcoded secrets", async () => {
    await page.getByRole("link", { name: "Variables" }).click();
    await expect(
      page.getByText("3 secrets hardcoded in antelope.config.ts"),
    ).toBeVisible();
    const banner = page.getByText(
      /no envOverrides entry, so each environment signs with the same value/,
    );
    for (const path of PLAYGROUND_HARDCODED) {
      await expect(banner).toContainText(path);
    }
    await expect(banner).toContainText(
      'DMS_JWT_SECRET: "modules.dms.config.auth.jwtSecret",',
    );
    await saveProof(page, "variables-hardcoded");
  });

  await test.step("the table shows wired, plain, secret and overridden rows", async () => {
    const rows = page.getByRole("row");
    await expect(
      rows.filter({ hasText: /Follows worker · MONGO_URL/ }),
    ).toContainText("From resources");
    await expect(
      rows.filter({ hasText: "pk_test_mock_publishable" }),
    ).toContainText("Provided by you");
    await expect(rows.filter({ hasText: "Secret · write-only" })).toHaveCount(
      2,
    );
    const overridden = rows.filter({ hasText: "production · worker" });
    await expect(overridden).toContainText("Overridden");
    await expect(overridden).toContainText("web follows worker · MONGO_URL");
    await saveProof(page, "variables-page");
    await overridden.scrollIntoViewIfNeeded();
    await saveProof(page, "variables-overridden");
  });

  await test.step("the environments banner narrows the table to production", async () => {
    await page.getByRole("link", { name: "production", exact: true }).click();
    await expect(page).toHaveURL(/\/variables\?environment=production$/);
    await expect(
      page.getByRole("row").filter({ hasText: "preview ·" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("row").filter({ hasText: "production · web" }),
    ).toHaveCount(3);
  });

  await test.step("Set value replaces STRIPE_SECRET_KEY without showing it", async () => {
    const row = page
      .getByRole("row")
      .filter({ hasText: "STRIPE_SECRET_KEY" })
      .filter({ hasText: "production · web" });
    await row.getByRole("button", { name: "Set value" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Replace STRIPE_SECRET_KEY")).toBeVisible();
    await expect(
      dialog.getByText("AntelopeJS Cloud never sends a secret back"),
    ).toBeVisible();
    await dialog.getByLabel("Value").fill(secret);
    await saveProof(page, "variables-set-value");
    await dialog.getByRole("button", { name: "Save secret" }).click();
    await expect(page.getByText("Value saved", { exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("Secret · write-only");
    await saveProof(page, "variables-saved");
  });

  await test.step("the mock holds the new secret", async () => {
    const stored = storedVariablesSchema.parse(
      await (await request.get(`${MOCK_CLOUD_ORIGIN}/__mock/variables`)).json(),
    );
    expect(
      stored.variables.find(
        ({ serviceId, key }) =>
          serviceId === "svc-production-web" && key === "STRIPE_SECRET_KEY",
      )?.value,
    ).toBe(secret);
  });

  await test.step("Add variable asks for a service, a name and a value", async () => {
    await page.getByRole("button", { name: "Add variable" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Add a variable")).toBeVisible();
    await expect(
      dialog.getByText("A secret can be replaced, never read back"),
    ).toBeVisible();
    await saveProof(page, "variables-add-dialog");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  await test.step("no answer and no console message carried the secret", async () => {
    const answers = await Promise.all(bodies);
    expect(answers.length).toBeGreaterThan(0);
    expect(answers.filter((answer) => answer.includes(secret))).toEqual([]);
    expect(messages.filter((message) => message.includes(secret))).toEqual([]);
  });
});
