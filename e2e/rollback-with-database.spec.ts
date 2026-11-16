import { type APIRequestContext, expect, test } from "@playwright/test";
import { z } from "zod";
import {
  connectProject,
  controlMock,
  type JsonObject,
  startSignedOut,
} from "./dashboard";
import { ensureOwner, saveProof, signIn, valueOf } from "./session";
import { MOCK_CLOUD_ORIGIN } from "./stack";
import { deploymentRow, openDeployments, sidebarLink } from "./support";

const PROJECT = "prj-acme-shop";
const PRODUCTION = "env-production";
const APP = `svc-${PRODUCTION}-web`;
const SEEDED_COMMIT = "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3";
const NO_PORT = "cloud.errors.builds.missing_port";
const LIVE_UPDATE = { timeout: 15_000 };

/** The Redis the playground's nodemailer module needs; Resources creates it as a database service of the environment. */
const REDIS = {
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
};

/** Production serving #2, with the app as its only service. */
const PRODUCTION_ONLY: JsonObject = {
  projectId: PROJECT,
  environments: [
    {
      id: PRODUCTION,
      name: "production",
      branch: "env/production",
      url: "https://production.acme-shop.example.test",
      isProtected: true,
      serving: { number: 2, commit: SEEDED_COMMIT },
      services: ["web"],
    },
  ],
};

const deploymentSchema = z.object({ deploymentId: z.string() });
const requestsSchema = z.object({ requests: z.array(z.string()) });

function commitOf(number: number): string {
  return String(number).repeat(40);
}

/** Starts a deployment of `commit` on production and answers its id. */
async function deploy(
  request: APIRequestContext,
  commit: string,
  failureKey?: string,
): Promise<string> {
  const answer = await request.post(
    `${MOCK_CLOUD_ORIGIN}/__mock/deployments/commit`,
    { data: { environmentId: PRODUCTION, commit, failureKey } },
  );
  expect(answer.ok()).toBe(true);
  return deploymentSchema.parse(await answer.json()).deploymentId;
}

function advance(
  request: APIRequestContext,
  deploymentId: string,
  status: string,
): Promise<void> {
  return controlMock(request, "deployments/advance", { deploymentId, status });
}

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

test.afterAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await startSignedOut(request);
  await request.dispose();
});

test("the owner rolls production back when it runs a database, and reads why a built image was not deployed", async ({
  page,
  request,
}) => {
  const api = await startSignedOut(request);
  await controlMock(request, "catalog", { entries: [REDIS] });
  await connectProject(api, request, PROJECT);
  await controlMock(request, "environments", PRODUCTION_ONLY);

  await test.step("Resources creates the database production runs beside the app", async () => {
    await signIn(page);
    await sidebarLink(page, "Resources").click();
    await page.getByRole("link", { name: /^production/ }).click();
    await page.getByRole("button", { name: "Review plan" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create on production" })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("link", { name: /Redis/ })).toContainText(
      "Running",
    );
    await saveProof(page, "rollback-database-created");
  });

  const first = await deploy(request, commitOf(3));
  await advance(request, first, "succeeded");
  const second = await deploy(request, commitOf(4));
  await advance(request, second, "succeeded");
  const refused = await deploy(request, commitOf(5), NO_PORT);
  await advance(request, refused, "failed");

  await test.step("Deployments lists the two that went live and the one that never deployed", async () => {
    await openDeployments(page);
    await expect(deploymentRow(page, "production", "#5")).toContainText(
      "Failed",
    );
    await expect(deploymentRow(page, "production", "#4")).toContainText("Live");
    await expect(deploymentRow(page, "production", "#3")).toContainText(
      "Superseded",
    );
    await saveProof(page, "rollback-database-list");
  });

  await test.step("the image with no port says so, not that it failed its health check", async () => {
    await deploymentRow(page, "production", "#5").click();
    await expect(valueOf(page, "Status")).toHaveText("Failed", LIVE_UPDATE);
    const reason = page
      .locator('[data-slot="description"]')
      .filter({ hasText: "The service has no port" });
    await expect(reason).toContainText(
      "AntelopeJS Cloud can neither route to it nor check it.",
    );
    await expect(reason).toContainText("production still serves #4.");
    await saveProof(page, "rollback-database-no-port");
  });

  await test.step("production goes back to the superseded deployment and only the app moves", async () => {
    await openDeployments(page);
    await deploymentRow(page, "production", "#3").click();
    await expect(
      page.getByText("Roll production back to #3", { exact: true }),
    ).toBeVisible();
    await saveProof(page, "rollback-database-offer");
    await page.getByRole("button", { name: "Roll back" }).click();
    const dialog = page.getByRole("dialog");
    const rollback = page.waitForResponse(
      (answer) =>
        answer.request().method() === "POST" &&
        answer.url().includes("/rollback"),
    );
    await dialog.getByRole("button", { name: "Roll back" }).click();
    expect((await rollback).status()).toBe(200);
    await expect(
      page.getByText("This environment already runs this deployment."),
    ).toBeVisible();

    const recorded = requestsSchema.parse(
      await (await request.get(`${MOCK_CLOUD_ORIGIN}/__mock/requests`)).json(),
    ).requests;
    expect(recorded.filter((line) => line.endsWith("/rollback"))).toStrictEqual(
      [`POST /api/cloud/services/${APP}/deployments/rev-${APP}-3/rollback`],
    );

    await openDeployments(page);
    await expect(deploymentRow(page, "production", "#6")).toContainText("Live");
    await expect(deploymentRow(page, "production", "#6")).toContainText(
      "Rollback",
    );
    await saveProof(page, "rollback-database-done");
  });
});
