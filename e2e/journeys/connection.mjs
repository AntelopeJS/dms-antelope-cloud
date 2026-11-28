import { expect } from "@playwright/test";
import { E2E_PROJECT, MOCK_CLOUD_ORIGIN } from "../stack.mjs";
import {
  managedMock,
  mock,
  mockRequests,
  ownerName,
  ownerTab,
  repository,
  sidebarLink,
  signIn,
  step,
  valueOf,
  withBackendEnvironment,
} from "../support.mjs";

/**
 * @typedef {import("../support.mjs").Journey} Journey
 * @typedef {import("@playwright/test").Page} Page
 */

const MOCK_HOST = new URL(MOCK_CLOUD_ORIGIN).host;
const MANAGED_BY_CLOUD = "Managed by AntelopeJS Cloud";

/**
 * The cloud requests only the workspace's token may make: a token limited to
 * one project is refused them, so a managed module never sends them.
 */
const WORKSPACE_REQUESTS = new Set([
  "GET /api/cloud/projects/",
  "POST /api/cloud/projects/",
  "GET /api/cloud/onboarding/",
]);

/**
 * Expects the Connection page to read as connected and managed: its project,
 * and none of the actions of a signed-in workspace.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function expectManagedConnection(page) {
  await expect(valueOf(page, "Account")).toContainText(MANAGED_BY_CLOUD);
  await expect(valueOf(page, "Credentials")).toContainText(MANAGED_BY_CLOUD);
  await expect(valueOf(page, "Project")).toContainText("acme-shop");
  await expect(valueOf(page, "Region")).toContainText("eu-central");
  await expect(valueOf(page, "Workspace")).toBeHidden();
  await expect(valueOf(page, "Connected by")).toBeHidden();
  for (const name of [
    "Connect",
    "Cancel",
    "Choose project",
    "Disconnect",
    "Sign out",
  ]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  }
}

/**
 * Chooses acme-shop and expects the project, its region and its GitHub remote.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function chooseProject(page) {
  const { GITHUB_REPOSITORY } = await repository();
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
      name: GITHUB_REPOSITORY,
    }),
  ).toHaveAttribute("href", `https://github.com/${GITHUB_REPOSITORY}`);
}

/**
 * Chooses the project once the cloud revoked the sign-in, and expects the refusal and the offer to sign in again.
 *
 * @param {Page} page The owner's page
 * @returns {Promise<void>}
 */
async function refuseForARevokedSignIn(page) {
  await page.getByRole("button", { name: "Choose project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "acme-shop" }).click();
  await mock("revoke");
  await dialog.getByRole("button", { name: "Use this project" }).click();
  await expect(
    page.getByText(
      "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
    ),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText("Your AntelopeJS Cloud sign-in was revoked"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in again" }),
  ).toBeVisible();
}

/** @type {Journey[]} */
export const journeys = [
  {
    id: "connect-choose-disconnect",
    title:
      "the owner connects the workspace to AntelopeJS Cloud, chooses its project, then disconnects",
    entryPoint: "/modules/antelope-cloud/connection",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const { newGitHubRepository } = await repository();

      await step(ctx, "reset the mock cloud and sign in", async () => {
        await newGitHubRepository(E2E_PROJECT);
        await mock("reset");
        await signIn(tab);
        await sidebarLink(page, "Connection").click();
      });

      await step(
        ctx,
        "Connection says the workspace is not connected",
        async () => {
          await expect(
            page.getByText("Not connected to AntelopeJS Cloud"),
          ).toBeVisible();
          await expect(
            page.getByText("Not connected", { exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("link", { name: "Start the first-run setup" }),
          ).toHaveAttribute("href", "/modules/antelope-cloud/setup");
        },
      );

      await step(
        ctx,
        "Connect shows the code and the link to confirm it",
        async () => {
          await page.getByRole("button", { name: "Connect" }).click();
          await expect(page.getByText("Waiting for approval")).toBeVisible();
          await expect(page.getByText("MOCK-CODE")).toBeVisible();
          await expect(
            page.getByRole("link", { name: `Open ${MOCK_HOST}/cloud/device` }),
          ).toHaveAttribute(
            "href",
            `${MOCK_CLOUD_ORIGIN}/cloud/device?user_code=MOCK-CODE`,
          );
        },
      );

      await step(
        ctx,
        "an approval shows the workspace without a reload",
        async () => {
          await mock("device", { decision: "approve" });
          await expect(
            page.getByText("Choose the project this DMS publishes"),
          ).toBeVisible();
          await expect(valueOf(page, "Workspace")).toContainText("Acme");
          await expect(valueOf(page, "Connected by")).toHaveText(
            ownerName(ctx),
          );
          await expect(valueOf(page, "Project")).toHaveText("Not chosen");
        },
      );

      await step(ctx, "the owner chooses the project", () =>
        chooseProject(page),
      );

      await step(
        ctx,
        "Disconnect forgets the project and keeps the sign-in",
        async () => {
          await page.getByRole("button", { name: "Disconnect" }).click();
          const dialog = page.getByRole("dialog");
          await expect(
            dialog.getByText("Disconnect this project?"),
          ).toBeVisible();
          await dialog.getByRole("button", { name: "Disconnect" }).click();
          await expect(valueOf(page, "Project")).toHaveText("Not chosen");
          await expect(valueOf(page, "Workspace")).toContainText("Acme");
          await expect(
            page.getByText("Choose the project this DMS publishes"),
          ).toBeVisible();
        },
      );

      await step(
        ctx,
        "a project refused for a revoked sign-in says why and offers to sign in again",
        () => refuseForARevokedSignIn(page),
      );

      await step(
        ctx,
        "Sign out returns to the not-connected state",
        async () => {
          await page.getByRole("button", { name: "Sign out" }).click();
          const dialog = page.getByRole("dialog");
          await expect(
            dialog.getByText("Sign out of AntelopeJS Cloud?"),
          ).toBeVisible();
          await dialog.getByRole("button", { name: "Sign out" }).click();
          await expect(
            page.getByText("Not connected to AntelopeJS Cloud"),
          ).toBeVisible();
          await expect(valueOf(page, "Connected by")).toBeHidden();
        },
      );
    },
  },
  {
    id: "refused-and-expired-codes",
    title:
      "a code refused in AntelopeJS Cloud, then one that expires, each says why and offers a new code, and the next approved code connects",
    entryPoint: "/modules/antelope-cloud/connection, POST /__mock/device",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;

      await step(ctx, "reset the mock cloud and open Connection", async () => {
        await mock("reset");
        await signIn(tab);
        await sidebarLink(page, "Connection").click();
        await page.getByRole("button", { name: "Connect" }).click();
        await expect(page.getByText("MOCK-CODE")).toBeVisible();
      });

      await step(
        ctx,
        "a refused code says so without a reload, and offers to connect again",
        async () => {
          await mock("device", { decision: "deny" });
          await expect(page.getByText("The sign-in was refused")).toBeVisible();
          await expect(
            page.getByText(
              "The code was declined in AntelopeJS Cloud. Connect again to get a new one.",
            ),
          ).toBeVisible();
          await expect(page.getByText("MOCK-CODE")).toBeHidden();
          await expect(valueOf(page, "Connected by")).toBeHidden();
        },
      );

      await step(
        ctx,
        "a new code that expires before its approval says so",
        async () => {
          await page.getByRole("button", { name: "Connect again" }).click();
          await expect(page.getByText("Waiting for approval")).toBeVisible();
          await expect(page.getByText("MOCK-CODE")).toBeVisible();
          await mock("device", { decision: "expire" });
          await expect(
            page.getByText("The code expired before it was approved"),
          ).toBeVisible();
          await expect(
            page.getByText("Connect again to get a new code."),
          ).toBeVisible();
        },
      );

      await step(
        ctx,
        "the next code, approved, connects the workspace",
        async () => {
          await page.getByRole("button", { name: "Connect again" }).click();
          await expect(page.getByText("MOCK-CODE")).toBeVisible();
          await mock("device", { decision: "approve" });
          await expect(
            page.getByText("Choose the project this DMS publishes"),
          ).toBeVisible();
          await expect(valueOf(page, "Connected by")).toHaveText(
            ownerName(ctx),
          );
          await expect(
            page.getByText("The code expired before it was approved"),
          ).toBeHidden();
        },
      );
    },
  },
  {
    id: "managed-development-environment",
    title:
      "a DMS in an AntelopeJS Cloud development environment is connected from its first start, and its first-run setup opens at Plan",
    entryPoint:
      "/modules/antelope-cloud/connection, ANTELOPE_CLOUD_TOKEN and ANTELOPE_CLOUD_PROJECT_ID",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      const { MOCK_MANAGED_PROJECT_ID, MOCK_MANAGED_TOKEN } =
        await managedMock();
      const { GITHUB_REPOSITORY, newGitHubRepository } = await repository();

      await withBackendEnvironment(
        ctx,
        {
          ANTELOPE_CLOUD_TOKEN: MOCK_MANAGED_TOKEN,
          ANTELOPE_CLOUD_PROJECT_ID: MOCK_MANAGED_PROJECT_ID,
        },
        async () => {
          await step(
            ctx,
            "Connection reads connected and managed, with no sign-in to start or end",
            async () => {
              await newGitHubRepository(E2E_PROJECT);
              await mock("reset");
              await signIn(tab);
              await sidebarLink(page, "Connection").click();
              await expectManagedConnection(page);
              await expect(
                page.getByText("Not connected to AntelopeJS Cloud"),
              ).toBeHidden();
              await expect(page.getByText(MOCK_MANAGED_TOKEN)).toBeHidden();
            },
          );

          await step(
            ctx,
            "the Overview leads to the first-run setup, which opens at Plan with the project and the origin repository chosen",
            async () => {
              await sidebarLink(page, "Overview").click();
              await page
                .getByRole("link", { name: "Open first-run setup" })
                .click();
              await expect(
                page.getByText("Review the plan, then apply it"),
              ).toBeVisible();
              await expect(valueOf(page, "1 · Connect")).toContainText("Done");
              await expect(valueOf(page, "1 · Connect")).toContainText(
                MANAGED_BY_CLOUD,
              );
              await expect(valueOf(page, "2 · Project")).toContainText("Done");
              await expect(valueOf(page, "3 · Repository")).toContainText(
                "Done",
              );
              await expect(valueOf(page, "4 · Plan")).toContainText("Now");
              await expect(valueOf(page, "Project")).toContainText("acme-shop");
              await expect(valueOf(page, "Repository")).toContainText(
                GITHUB_REPOSITORY,
              );
              await expect(
                page.getByRole("button", { name: "Create a project" }),
              ).toBeHidden();
              expect(
                (await mockRequests()).filter((request) =>
                  WORKSPACE_REQUESTS.has(request),
                ),
              ).toEqual([]);
            },
          );

          await step(
            ctx,
            "applying the plan finishes on the managed project and lands on the Overview",
            async () => {
              await page.getByRole("button", { name: "Apply plan" }).click();
              const dialog = page.getByRole("dialog");
              await expect(dialog.getByText("Apply the plan?")).toBeVisible();
              await dialog.getByRole("button", { name: "Apply plan" }).click();
              await expect(page).toHaveURL(
                /\/modules\/antelope-cloud\/overview$/u,
              );
              await expect(valueOf(page, "Project")).toContainText("acme-shop");
              await expect(
                page.getByRole("link", { name: "Open first-run setup" }),
              ).toBeHidden();
              expect(
                (await mockRequests()).filter(
                  (request) =>
                    WORKSPACE_REQUESTS.has(request) ||
                    request === "POST /api/cloud/cli/device",
                ),
              ).toEqual([]);
            },
          );
        },
      );
    },
  },
];
