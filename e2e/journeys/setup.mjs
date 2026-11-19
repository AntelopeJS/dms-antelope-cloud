import { expect } from "@playwright/test";
import { environmentRow, openPage, TALL_VIEWPORT } from "../pipeline.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import {
  mock,
  mockRequests,
  ownerTab,
  repository,
  signIn,
  step,
  valueOf,
} from "../support.mjs";

/** @typedef {import("../support.mjs").Journey} Journey */

/** @type {Journey[]} */
export const journeys = [
  {
    id: "first-run-setup",
    title: "the owner puts a new project online through the first-run setup",
    entryPoint: "/modules/antelope-cloud/setup",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);

      await (await repository()).newGitHubRepository(E2E_PROJECT);
      await mock("reset");

      await step(
        ctx,
        "the Overview's call to action opens the setup, which starts at Connect",
        async () => {
          await signIn(tab);
          await page
            .getByRole("link", { name: "Start the first-run setup" })
            .click();
          await expect(
            page.getByRole("heading", { name: "First-run setup", level: 1 }),
          ).toBeVisible();
          await expect(
            page.getByText("Not connected to AntelopeJS Cloud"),
          ).toBeVisible();
          await expect(valueOf(page, "1 · Connect")).toContainText("Now");
        },
      );

      await step(
        ctx,
        "Connect shows the code, and its approval moves to Project",
        async () => {
          await page.getByRole("button", { name: "Connect" }).click();
          await expect(page.getByText("MOCK-CODE")).toBeVisible();
          await mock("device", { decision: "approve" });
          await expect(
            page.getByText("Choose the project", { exact: true }),
          ).toBeVisible();
          await expect(valueOf(page, "1 · Connect")).toContainText("Done");
        },
      );

      await step(
        ctx,
        "the owner plans a new project, which AntelopeJS Cloud does not have yet",
        async () => {
          await page.getByRole("button", { name: "Create a project" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Create a project")).toBeVisible();
          await dialog
            .getByRole("textbox", { name: "Project name" })
            .fill("acme-blog");
          await dialog
            .getByRole("button", { name: "Plan this project" })
            .click();
          await expect(
            page.getByText("Review the plan, then apply it"),
          ).toBeVisible();
          await expect(valueOf(page, "Project")).toContainText("acme-blog");
          expect(JSON.stringify(await mockRequests())).not.toContain(
            "POST /api/cloud/projects/",
          );
        },
      );

      await step(ctx, "the owner adds Staging to the plan", async () => {
        await page.getByRole("button", { name: "Choose environments" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByText("Staging · env/staging").click();
        await dialog.getByRole("button", { name: "Save environments" }).click();
        await expect(valueOf(page, "Staging")).toContainText("env/staging");
      });

      await step(
        ctx,
        "applying the plan puts the project online and lands on the Overview",
        async () => {
          await page.getByRole("button", { name: "Apply plan" }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.getByText("Apply the plan?")).toBeVisible();
          await dialog.getByRole("button", { name: "Apply plan" }).click();
          await expect(page).toHaveURL(/\/modules\/antelope-cloud\/overview$/u);
          await expect(
            page.getByRole("heading", { name: "Overview", level: 1 }),
          ).toBeVisible();
          await expect(valueOf(page, "Project")).toContainText("acme-blog");
        },
      );

      await step(
        ctx,
        "the Environments page lists Production and Staging",
        async () => {
          await openPage(page, "Environments");
          await expect(environmentRow(page, "env/staging")).toBeVisible();
          await expect(environmentRow(page, "env/production")).toContainText(
            "Production",
          );
        },
      );
    },
  },
];
