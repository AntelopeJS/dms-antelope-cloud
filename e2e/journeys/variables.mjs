import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { z } from "zod";
import {
  connectThroughDashboard,
  dashboardUrl,
  mock,
  mockState,
  ownerTab,
  sidebarLink,
  signIn,
  step,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 */

const OVERVIEW = "/modules/antelope-cloud/overview";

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

/**
 * Signs the workspace out when it is signed in, then returns to the overview.
 *
 * @param {import("../support.mjs").Ctx} ctx The journey
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function signOutIfConnected(ctx, page) {
  await sidebarLink(page, "Connection").click();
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
  await page.goto(dashboardUrl(ctx, OVERVIEW));
}

/**
 * Opens Variables and expects the warning about the playground's hardcoded secrets.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function expectHardcodedWarning(page) {
  await sidebarLink(page, "Variables").click();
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
}

/**
 * Replaces STRIPE_SECRET_KEY of production's web through Set value.
 *
 * @param {Page} page The owner's page
 * @param {string} secret The new value
 * @returns {Promise<void>}
 */
async function replaceSecret(page, secret) {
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
  await dialog.getByRole("button", { name: "Save secret" }).click();
  await expect(page.getByText("Value saved", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText("Secret · write-only");
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "variables-and-secret",
    title:
      "the owner reads each environment's variables and replaces a secret it never sees again",
    entryPoint: "/modules/antelope-cloud/variables",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const secret = `sk_live_e2e_${randomUUID()}`;
      /** @type {Promise<string>[]} */
      const bodies = [];
      /** @type {string[]} */
      const messages = [];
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

      await step(
        ctx,
        "reset the mock cloud and connect acme-shop",
        async () => {
          await mock("reset");
          await signIn(tab);
          await signOutIfConnected(ctx, page);
          await connectThroughDashboard(page);
        },
      );

      await step(
        ctx,
        "Variables warns about the playground's hardcoded secrets",
        () => expectHardcodedWarning(page),
      );

      await step(
        ctx,
        "the table shows wired, plain, secret and overridden rows",
        async () => {
          const rows = page.getByRole("row");
          await expect(
            rows.filter({ hasText: /Follows worker · MONGO_URL/ }),
          ).toContainText("From resources");
          await expect(
            rows.filter({ hasText: "pk_test_mock_publishable" }),
          ).toContainText("Provided by you");
          await expect(
            rows.filter({ hasText: "Secret · write-only" }),
          ).toHaveCount(2);
          const overridden = rows.filter({ hasText: "production · worker" });
          await expect(overridden).toContainText("Overridden");
          await expect(overridden).toContainText(
            "web follows worker · MONGO_URL",
          );
          await overridden.scrollIntoViewIfNeeded();
        },
      );

      await step(
        ctx,
        "the environments banner narrows the table to production",
        async () => {
          await page
            .getByRole("link", { name: "production", exact: true })
            .click();
          await expect(page).toHaveURL(/\/variables\?environment=production$/);
          await expect(
            page.getByRole("row").filter({ hasText: "preview ·" }),
          ).toHaveCount(0);
          await expect(
            page.getByRole("row").filter({ hasText: "production · web" }),
          ).toHaveCount(3);
        },
      );

      await step(
        ctx,
        "Set value replaces STRIPE_SECRET_KEY without showing it",
        () => replaceSecret(page, secret),
      );

      await step(ctx, "the mock holds the new secret", async () => {
        const stored = storedVariablesSchema.parse(
          await mockState("variables"),
        );
        expect(
          stored.variables.find(
            ({ serviceId, key }) =>
              serviceId === "svc-production-web" && key === "STRIPE_SECRET_KEY",
          )?.value,
        ).toBe(secret);
      });

      await step(
        ctx,
        "Add variable asks for a service, a name and a value",
        async () => {
          await page.getByRole("button", { name: "Add variable" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Add a variable")).toBeVisible();
          await expect(
            dialog.getByText("A secret can be replaced, never read back"),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
        },
      );

      await step(
        ctx,
        "no answer and no console message carried the secret",
        async () => {
          const answers = await Promise.all(bodies);
          expect(answers.length).toBeGreaterThan(0);
          expect(answers.filter((answer) => answer.includes(secret))).toEqual(
            [],
          );
          expect(
            messages.filter((message) => message.includes(secret)),
          ).toEqual([]);
        },
      );
    },
  },
];
