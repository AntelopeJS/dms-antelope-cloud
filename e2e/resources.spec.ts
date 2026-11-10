import { expect, test } from "@playwright/test";
import {
  connectProject,
  ensureOwner,
  orderMock,
  saveProof,
  signInAsOwner,
} from "./support";

const PRODUCTION_ID = "env-production";

/** The catalog the run gives the mock: the playground's modules need a Redis, and a PostgreSQL Cloud does not run. */
const CATALOG = [
  {
    module: "@antelopejs/nodemailer",
    engine: "redis",
    mode: "single",
    label: "Redis",
    version: "7",
    volumeGb: 1,
    instances: 1,
    backups: false,
    connectionVariable: "REDIS_URL",
    monthlyCost: { included: false, currency: "EUR", floor: 1.2, ceiling: 2.4 },
    offered: true,
    requiredTier: "free",
  },
  {
    module: "@antelopejs/file-storage-local",
    engine: "postgres",
    mode: "single",
    label: "PostgreSQL",
    version: "16",
    volumeGb: 10,
    instances: 1,
    backups: false,
    connectionVariable: "POSTGRES_URL",
    monthlyCost: null,
    offered: false,
    requiredTier: "pro",
  },
];

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

test("the owner reviews the plan of an environment, applies it, and sees the Free plan refuse it", async ({
  page,
  request,
}) => {
  await test.step("reset the mock cloud and give it the catalog", async () => {
    await orderMock(request, "reset");
    await orderMock(request, "catalog", JSON.stringify({ entries: CATALOG }));
  });

  await test.step("sign in, connect the workspace and choose the project", async () => {
    await signInAsOwner(page);
    await connectProject(page, request);
  });

  await test.step("Resources lists the environments of the project to choose from", async () => {
    await page.getByRole("link", { name: "Resources" }).click();
    await expect(
      page.getByRole("heading", { name: "Resources", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /^preview/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^production/ })).toBeVisible();
    await saveProof(page, "resources-environments");
  });

  await test.step("an environment shows a planned Redis and a PostgreSQL Cloud cannot provide", async () => {
    await page.getByRole("link", { name: /^production/ }).click();
    await expect(page).toHaveURL(/resources\?environment=production$/);
    await expect(
      page.getByText("1 dependency on production isn't running yet"),
    ).toBeVisible();
    const redis = page.getByRole("link", { name: /Redis/ });
    await expect(redis).toContainText("To create");
    await expect(redis).toContainText("REDIS_URL");
    await expect(redis).toContainText("No backups");
    const postgres = page.getByRole("link", { name: /PostgreSQL/ });
    await expect(postgres).toContainText("Not available");
    await expect(postgres).toContainText(
      "Point the app to a database you run elsewhere",
    );
    await saveProof(page, "resources-planned");
  });

  await test.step("the plan dialog lists what would be created and offers to apply it", async () => {
    await page.getByRole("button", { name: "Review plan" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText("Create 1 dependency on production?"),
    ).toBeVisible();
    await expect(
      dialog.getByText("Redis 7 for @antelopejs/nodemailer"),
    ).toBeVisible();
    await expect(dialog.getByText(/Redis runs without backups/)).toBeVisible();
    await saveProof(page, "resources-plan");
  });

  await test.step("applying the plan shows the database running", async () => {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create on production" })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("link", { name: /Redis/ })).toContainText(
      "Running",
    );
    await expect(
      page.getByText("1 dependency on production isn't running yet"),
    ).toBeHidden();
    await saveProof(page, "resources-applied");
  });

  await test.step("the Free plan refuses the plan: its reason shows and there is nothing to apply", async () => {
    await orderMock(
      request,
      "resources",
      JSON.stringify({ environmentId: PRODUCTION_ID, resources: [] }),
    );
    await orderMock(request, "tier", JSON.stringify({ tier: "free" }));
    await page.reload();
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: "Review plan" }).click();
      await expect(dialog).toBeVisible({ timeout: 1_500 });
    }).toPass();
    await expect(
      dialog.getByText("production cannot create 1 dependency yet"),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "This environment would pass the service limit of its plan. Remove a service or upgrade the plan.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Create on production" }),
    ).toHaveCount(0);
    await saveProof(page, "resources-free-refused");
  });
});
