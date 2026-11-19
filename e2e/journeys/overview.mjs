import { expect } from "@playwright/test";
import {
  preview,
  production,
  PRODUCTION_BRANCH,
  PRODUCTION_COMMIT,
  PROJECT,
  TALL_VIEWPORT,
} from "../pipeline.mjs";
import { E2E_PROJECT } from "../stack.mjs";
import {
  connectThroughApi,
  mock,
  mockRequests,
  moduleRoute,
  ownerTab,
  repository,
  signIn,
  step,
  valueOf,
} from "../support.mjs";

/** @typedef {import("../support.mjs").Journey} Journey */

const PROMOTION_REQUEST = `POST /api/cloud/projects/${PROJECT}/environments/env-production/promotion`;

/** @type {Journey[]} */
export const journeys = [
  {
    id: "overview-states",
    tag: "@smoke",
    title:
      "the Overview says what runs where, a failed build, and a project with one environment",
    entryPoint: "/modules/antelope-cloud/overview",
    async run(ctx) {
      const tab = await ownerTab(ctx);
      const { page } = tab;
      await page.setViewportSize(TALL_VIEWPORT);
      await (await repository()).newGitHubRepository(E2E_PROJECT);
      await mock("reset");

      await step(
        ctx,
        "a workspace not connected is asked to put the project online",
        async () => {
          await signIn(tab);
          await expect(
            page.getByText("Put this project online with AntelopeJS Cloud"),
          ).toBeVisible();
          await expect(
            page.getByRole("link", { name: "Start the first-run setup" }),
          ).toBeVisible();
        },
      );

      await step(
        ctx,
        "a failed build of a Production that tracks no branch shows beside the version that kept the traffic",
        async () => {
          await connectThroughApi(ctx, PROJECT);
          await mock("environments", {
            projectId: PROJECT,
            environments: [
              preview("6".repeat(40)),
              production(PRODUCTION_COMMIT, null),
            ],
          });
          await mock("fail-next-build");
          await moduleRoute(
            ctx,
            "POST",
            "environments/promote?environment=env-preview",
          );
          expect(JSON.stringify(await mockRequests())).toContain(
            PROMOTION_REQUEST,
          );
          await page.reload();
          await expect(valueOf(page, "Project")).toContainText("acme-shop");
          await expect(
            page.getByText("#3 failed · #2 keeps the traffic"),
          ).toBeVisible();
        },
      );

      await step(
        ctx,
        "a project with one environment is told to add Staging",
        async () => {
          await mock("environments", {
            projectId: PROJECT,
            environments: [production(PRODUCTION_COMMIT, PRODUCTION_BRANCH)],
          });
          await page.reload();
          await expect(page.getByText("Test before going live")).toBeVisible();
        },
      );
    },
  },
];
