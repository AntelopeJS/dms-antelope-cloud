import assert from "node:assert/strict";
import {
  APP,
  apply,
  bannerSchema,
  held,
  lacksOnThePlan,
  steps,
  withEmptyProduction,
} from "../helpers/managed-production";
import { readRoute } from "../helpers/pages";
import { PUBLISH_REQUEST, requestPublish } from "../helpers/publishing";
import { MOCK_MANAGED_TOKEN } from "../mock-cloud-managed";

const VOLUME_LIMIT = "cloud.errors.limits.volumes_per_workspace";
const TIER_REFUSAL = "cloud.errors.settings.tier.storage";
const NOT_KEPT =
  /plan includes no more.*files are not kept across deployments/s;

describe("First-run setup of a managed project whose workspace plan holds no volume", () => {
  const cloud = withEmptyProduction();

  for (const refusal of [VOLUME_LIMIT, TIER_REFUSAL]) {
    it(`does not block on the app's volume when Cloud refuses it with ${refusal}, and says its files are not kept across deployments`, async () => {
      cloud().refuseVolumes(refusal);

      const { checklist, warning } = await apply();
      const done = await readRoute("setup", "/step", bannerSchema);

      assert.deepEqual(
        checklist.filter(({ step }) => step === "storage"),
        [
          {
            step: "storage",
            name: "production",
            outcome: "not_on_plan",
            key: "FILE_STORAGE_PATH",
          },
        ],
      );
      assert.match(warning ?? "", NOT_KEPT);
      assert.deepEqual(await lacksOnThePlan(), []);
      assert.deepEqual(await steps(), [
        "Done",
        "Done",
        "Done",
        "Done",
        "Done",
        "Done",
      ]);
      assert.equal(done?.title, "acme-shop is ready on AntelopeJS Cloud");
      assert.match(done?.description ?? "", NOT_KEPT);
      assert.equal(held(cloud(), APP).FILE_STORAGE_PATH, undefined);
    });
  }

  it("lets a publish to Production go on", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);
    await apply();

    const started = await requestPublish({
      ...PUBLISH_REQUEST,
      environment: "production",
    });

    assert.equal(started.status, 202, started.refusal?.message);
  });

  it("gives the app its volume and points its files at it once the plan holds one, and stops saying they are lost", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);
    await apply();
    cloud().refuseVolumes(null);

    const { warning } = await apply();
    const done = await readRoute("setup", "/step", bannerSchema);

    assert.equal(warning, undefined);
    assert.equal(held(cloud(), APP).FILE_STORAGE_PATH, "/data/files");
    assert.doesNotMatch(done?.description ?? "", NOT_KEPT);
    assert.deepEqual(await lacksOnThePlan(), []);
  });

  it("plans the folder of a volume someone attached since, instead of trusting the refusal it recorded", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);
    await apply();
    cloud().refuseVolumes(null);
    const attached = await fetch(
      `${cloud().origin}/api/cloud/services/${APP}/volumes`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${MOCK_MANAGED_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          name: "files",
          mountPath: "/data/files",
          sizeGb: 1,
        }),
      },
    );
    assert.equal(attached.status, 200);

    assert.deepEqual(await lacksOnThePlan(), [
      ["Production · app · FILE_STORAGE_PATH", "Folder on the volume"],
    ]);
  });
});
