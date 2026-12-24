import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { withProjectModules } from "../helpers/project";
import {
  FREE_REDIS_CATALOG,
  readBannerRoute,
  readPlanDialog,
  RUNNING_MONGODB,
} from "../helpers/resources";

describe("Resources page plan", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("tells how many dependencies are not running and offers to review the plan", async () => {
    await connectProject(cloud());

    const banner = await readBannerRoute("/banner", "production");

    assert.equal(
      banner?.title,
      "2 dependencies on production aren't running yet",
    );
    assert.deepEqual(banner?.actions, [
      {
        label: "Review plan",
        target: {
          url: "/dms/pages/modules/antelope-cloud/resources/apply?environment=production",
        },
        confirm: {
          from: "/dms/pages/modules/antelope-cloud/resources/plan-dialog?environment=production",
        },
      },
    ]);
  });

  it("says one dependency isn't running when the plan creates one", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const banner = await readBannerRoute("/banner", "production");

    assert.equal(banner?.title, "1 dependency on production isn't running yet");
  });

  it("shows no banner when every dependency already runs", async () => {
    await connectProject(cloud());
    cloud().setCatalog([]);

    assert.equal(await readBannerRoute("/banner", "production"), null);
  });

  it("offers the plan as Cloud computes it, with its cost and its warning for a database without backups", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", []);

    const dialog = await readPlanDialog("production");

    assert.equal(dialog.title, "Create 2 dependencies on production?");
    assert.equal(dialog.confirmLabel, "Create on production");
    assert.equal(dialog.blocked, false);
    assert.deepEqual(dialog.impact, [
      {
        icon: "i-ph-plus",
        label: "MongoDB 8.0 for @antelopejs/mongodb",
        count: "€6.40 – €9.60 / month",
      },
      {
        icon: "i-ph-plus",
        label: "Antelope Key-Value Store for @antelopejs/redis",
        count: "€1.20 – €2.40 / month",
      },
      {
        icon: "i-ph-prohibit",
        label:
          "PostgreSQL for @antelopejs/postgres: AntelopeJS Cloud cannot provide it",
      },
    ]);
    assert.equal(
      dialog.description,
      "Monthly cost: €7.60 – €12.00 / month. Antelope Key-Value Store runs without backups: keep nothing in it that you cannot rebuild. Services: 2 / 50 now, 4 after.",
    );
  });

  it("lists what already runs with an equals sign, and not as a thing to create", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const dialog = await readPlanDialog("production");

    assert.equal(dialog.title, "Create 1 dependency on production?");
    assert.deepEqual(dialog.impact?.[1], {
      icon: "i-ph-equals",
      label: "mongodb already runs for @antelopejs/mongodb",
    });
  });

  it("shows the refusal of a preview environment on the Free plan and offers nothing to apply", async () => {
    await connectProject(cloud());
    cloud().setTier("free");

    const dialog = await readPlanDialog("preview");

    assert.equal(dialog.title, "preview cannot create 1 dependency yet");
    assert.equal(dialog.blocked, true);
    const refusals = dialog.impact?.filter(
      ({ icon }) => icon === "i-ph-warning",
    );
    assert.deepEqual(
      refusals?.map(({ label }) => englishText(label)),
      [
        "A preview environment cannot run databases on the Free plan. Upgrade the plan or apply to another environment.",
      ],
    );
  });

  it("shows every refusal, in the order Cloud meets them", async () => {
    await connectProject(cloud());
    cloud().setTier("free");
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);
    cloud().setCatalog(FREE_REDIS_CATALOG);

    const dialog = await readPlanDialog("production");

    assert.equal(dialog.blocked, true);
    assert.deepEqual(
      dialog.impact
        ?.filter(({ icon }) => icon === "i-ph-warning")
        .map(({ label }) => label),
      [
        "$dms_antelope_cloud.errors.resources.over_service_limit",
        "$dms_antelope_cloud.errors.resources.over_database_limit",
      ],
    );
  });

  it("says there is nothing to create when the plan creates nothing", async () => {
    await connectProject(cloud());
    cloud().setCatalog([]);

    const dialog = await readPlanDialog("production");

    assert.equal(dialog.title, "Nothing to create on production");
    assert.equal(dialog.blocked, true);
  });

  it("explains why there is no plan while the sign-in is revoked", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();

    const dialog = await readPlanDialog("production");

    assert.equal(dialog.title, "Your AntelopeJS Cloud sign-in was revoked");
    assert.equal(dialog.blocked, true);
  });
});
