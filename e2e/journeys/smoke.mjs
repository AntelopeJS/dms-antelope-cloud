import { expect } from "@playwright/test";
import { E2E_PROJECT, MOCK_CLOUD_ORIGIN } from "../stack.mjs";
import {
  mock,
  mockRequests,
  ownerTab,
  repository,
  sidebarLink,
  signIn,
  step,
} from "../support.mjs";

/** @typedef {import("../support.mjs").Journey} Journey */

/** @type {[string, string[]][]} */
const SIDEBAR = [
  ["Release", ["Overview", "Unpublished changes", "Versions"]],
  ["Environments", ["Environments", "Deployments"]],
  ["AntelopeJS Cloud", ["Resources", "Variables", "Logs", "Connection"]],
];

const MOCK_HOST = new URL(MOCK_CLOUD_ORIGIN).host;

/** @type {Journey[]} */
export const journeys = [
  {
    id: "smoke",
    tag: "@smoke",
    title: "the owner browses the module and sees the cloud API status",
    entryPoint: "/modules/antelope-cloud/connection, GET /api/cloud/health",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;

      await step(ctx, "reset the mock cloud", async () => {
        await (await repository()).newGitHubRepository(E2E_PROJECT);
        await mock("reset");
      });

      await step(ctx, "sign in through the dashboard", () => signIn(tab));

      await step(
        ctx,
        "the sidebar lists the module's groups and pages",
        async () => {
          await expect(
            page.getByText("AntelopeJS Cloud", { exact: true }).first(),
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
        },
      );

      await step(ctx, "Connection shows the mock API online", async () => {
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
        expect(await mockRequests()).toEqual(["GET /api/cloud/health"]);
      });

      await step(
        ctx,
        "Connection shows the API unreachable once it fails",
        async () => {
          await mock("health", { kind: "error", status: 503 });
          await page.reload();
          const status = page.getByRole("definition").nth(1);
          await expect(status).toContainText("Unreachable");
          await expect(status).toContainText("HTTP 503");
        },
      );

      await step(
        ctx,
        "Connection arrives before an API that never answers is given up on",
        async () => {
          await mock("health", { kind: "silent" });
          const response = await page.reload();
          const html = await response?.text();
          expect(html).toContain("AntelopeJS Cloud API");
          expect(html).not.toContain("No answer within 3 s");
          await expect(page.getByRole("definition").nth(1)).toContainText(
            "No answer within 3 s",
          );
        },
      );
    },
  },
];
