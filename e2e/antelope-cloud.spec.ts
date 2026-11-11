import { expect, test } from "@playwright/test";
import {
  GITHUB_REPOSITORY,
  newGitHubRepository,
} from "../src/test/helpers/repository";
import { ensureOwner, saveProof, signIn, valueOf } from "./session";
import { E2E_PROJECT, MOCK_CLOUD_ORIGIN } from "./stack";
import { sidebarLink } from "./support";

const SIDEBAR: [string, string[]][] = [
  ["Release", ["Overview", "Unpublished changes", "Versions"]],
  ["Environments", ["Environments", "Deployments"]],
  ["AntelopeJS Cloud", ["Resources", "Variables", "Logs", "Connection"]],
];

const MOCK_HOST = new URL(MOCK_CLOUD_ORIGIN).host;

/** How long the run's first page may take: a fresh dev server compiles the module's pages on first visit. */
const FIRST_LOAD_TIMEOUT_MS = 30_000;

test.beforeAll(async ({ playwright }) => {
  await newGitHubRepository(E2E_PROJECT);
  const request = await playwright.request.newContext();
  await ensureOwner(request);
  await request.dispose();
});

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
    await signIn(page);
  });

  await test.step("the sidebar lists the module's groups and pages", async () => {
    await expect(
      page.getByText("AntelopeJS Cloud", { exact: true }).first(),
    ).toBeVisible();
    const groups = page
      .getByRole("navigation")
      .filter({ has: page.getByRole("link", { name: "Overview" }) })
      .getByRole("list");
    await expect(groups).toHaveCount(SIDEBAR.length, {
      timeout: FIRST_LOAD_TIMEOUT_MS,
    });
    for (const [index, [label, pages]] of SIDEBAR.entries()) {
      const group = groups.nth(index);
      await expect(group.getByRole("listitem").first()).toHaveText(label);
      await expect(group.getByRole("link")).toHaveText(pages);
    }
  });

  await test.step("Connection shows the mock API online", async () => {
    await sidebarLink(page, "Connection").click();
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

test("the owner connects the workspace to AntelopeJS Cloud, chooses its project, then disconnects", async ({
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
    await signIn(page);
    await sidebarLink(page, "Connection").click();
  });

  await test.step("Connection says the workspace is not connected", async () => {
    await expect(
      page.getByText("Not connected to AntelopeJS Cloud"),
    ).toBeVisible();
    await expect(
      page.getByText("Not connected", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Start the first-run setup" }),
    ).toHaveAttribute("href", "/modules/antelope-cloud/setup");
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
      valueOf(page, "Remote").getByRole("link", { name: GITHUB_REPOSITORY }),
    ).toHaveAttribute("href", `https://github.com/${GITHUB_REPOSITORY}`);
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
        "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
      ),
    ).toBeVisible();
    await saveProof(page, "connection-revoked-refusal");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText("Your AntelopeJS Cloud sign-in was revoked"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Sign in again" }),
    ).toBeVisible();
    await saveProof(page, "connection-revoked-banner");
  });

  await test.step("Sign out returns to the not-connected state", async () => {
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
    await saveProof(page, "connection-signed-out");
  });
});
