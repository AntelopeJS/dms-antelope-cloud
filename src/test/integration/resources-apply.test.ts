import assert from "node:assert/strict";
import { z } from "zod";
import { connectProject, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { withProjectModules } from "../helpers/project";
import {
  FREE_REDIS_CATALOG,
  postResourcesRoute,
  readBannerRoute,
  readCards,
  RUNNING_MONGODB,
} from "../helpers/resources";

const refusalSchema = z.object({ error: z.string(), message: z.string() });

describe("Resources page apply", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("creates the databases the plan lists, and the next read shows them running", async () => {
    await connectProject(cloud());

    const apply = await postResourcesRoute("/apply", "production");
    const cards = await readCards("production");

    assert.equal(apply.status, 200);
    assert.deepEqual(
      cards.map(({ title, state }) => [title, state]),
      [
        ["MongoDB", "Running"],
        ["Redis", "Running"],
        ["PostgreSQL", "Not available"],
      ],
    );
    assert.equal(await readBannerRoute("/banner", "production"), null);
    assert.ok(
      cloud().requests.includes(
        "POST /api/cloud/projects/prj-acme-shop/environments/env-production/resource-plan/apply",
      ),
    );
  });

  it("refuses a plan the Free plan refuses with the module's text for it, and creates nothing", async () => {
    await connectProject(cloud());
    cloud().setTier("free");

    const apply = await postResourcesRoute("/apply", "preview");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 409);
    assert.equal(
      refusal.message,
      "$dms_antelope_cloud.errors.resources.preview_environment",
    );
    assert.equal(
      englishText(refusal.message),
      "A preview environment cannot run databases on the Free plan. Upgrade the plan or apply to another environment.",
    );
    assert.equal(
      (await readCards("preview")).some(({ state }) => state === "Running"),
      false,
    );
  });

  it("refuses with the text of the first refusal Cloud names", async () => {
    await connectProject(cloud());
    cloud().setTier("free");
    cloud().setCatalog(FREE_REDIS_CATALOG);
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const apply = await postResourcesRoute("/apply", "production");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 409);
    assert.equal(
      refusal.message,
      "$dms_antelope_cloud.errors.resources.over_service_limit",
    );
  });

  it("says another apply is running, and to try again, when Cloud holds the lock", async () => {
    await connectProject(cloud());
    cloud().setApplyBusy(true);

    const apply = await postResourcesRoute("/apply", "production");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 503);
    assert.equal(
      englishText(refusal.message),
      "AntelopeJS Cloud is already applying resources to this environment. Try again in a moment.",
    );
  });

  it("refuses an environment the project does not list", async () => {
    await connectProject(cloud());

    const apply = await postResourcesRoute("/apply", "staging");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 422);
    assert.equal(
      englishText(refusal.message),
      "AntelopeJS Cloud has no such environment in this project.",
    );
  });

  it("refuses an apply from a workspace that is not connected, without asking Cloud", async () => {
    const apply = await postResourcesRoute("/apply", "production");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 409);
    assert.equal(
      englishText(refusal.message),
      "This workspace is not signed in to AntelopeJS Cloud.",
    );
    assert.deepEqual(cloud().requests, []);
  });

  it("refuses an apply once Cloud revoked the sign-in", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();

    const apply = await postResourcesRoute("/apply", "production");
    const refusal = refusalSchema.parse(await apply.json());

    assert.equal(apply.status, 409);
    assert.equal(
      englishText(refusal.message),
      "AntelopeJS Cloud refused the stored sign-in. Sign in again.",
    );
  });
});

describe("Resources page apply AntelopeJS Cloud answers with an error", () => {
  const cloud = withMockCloud();
  withProjectModules();

  for (const { answer, status, text } of [
    {
      answer: 422,
      status: 409,
      text: "AntelopeJS Cloud refused this change.",
    },
    {
      answer: 500,
      status: 502,
      text: "AntelopeJS Cloud did not answer. Try again in a moment.",
    },
  ]) {
    it(`says "${text}" when Cloud answers the apply with ${answer}`, async () => {
      await connectProject(cloud());
      cloud().failRequests({
        when: (request) => request.endsWith("/resource-plan/apply"),
        status: answer,
        code: "cloud.errors.resources.other",
      });

      const apply = await postResourcesRoute("/apply", "production");
      const refusal = refusalSchema.parse(await apply.json());

      assert.deepEqual(
        [apply.status, englishText(refusal.message)],
        [status, text],
      );
    });
  }
});
