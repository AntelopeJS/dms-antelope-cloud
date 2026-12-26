import assert from "node:assert/strict";
import { z } from "zod";
import {
  APP,
  apply,
  held,
  lacksOnThePlan,
  PRODUCTION,
  steps,
  withEmptyProduction,
} from "../helpers/managed-production";
import { readRoute } from "../helpers/pages";
import {
  PUBLISH_REQUEST,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import type { MockCloud } from "../mock-cloud";
import {
  MOCK_MANAGED_PROJECT_ID as PROJECT,
  MOCK_MANAGED_TOKEN,
} from "../mock-cloud-managed";

const VOLUME_LIMIT = "cloud.errors.limits.volumes_per_workspace";
const TIER_REFUSAL = "cloud.errors.settings.tier.storage";
const WORKSPACE_CEILING = /workspace holds as many volumes as its plan allows/;
const NO_VOLUMES = /plan includes no volumes/;

const actionsSchema = z
  .object({
    title: z.string(),
    actions: z.array(z.object({ label: z.string() })),
  })
  .nullable();

/** The title of the banner First-run setup shows now, and the labels of its actions. */
async function banner(): Promise<[string, string[]] | null> {
  const shown = await readRoute("setup", "/step", actionsSchema);
  return shown && [shown.title, shown.actions.map(({ label }) => label)];
}

async function publishToProduction(): Promise<{
  status: number;
  code: string | undefined;
  message: string | undefined;
}> {
  const answer = await requestPublish({
    ...PUBLISH_REQUEST,
    environment: "production",
  });
  return {
    status: answer.status,
    code: answer.refusal?.code,
    message: answer.refusal?.message,
  };
}

/** Has Cloud build Production as it is, as a module that let it through without its volume did on staging. */
async function deployAsItIs(cloud: MockCloud): Promise<void> {
  const promoted = await fetch(
    `${cloud.origin}/api/cloud/projects/${PROJECT}/environments/${PRODUCTION}/promotion`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${MOCK_MANAGED_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ branch: "env/production" }),
    },
  );
  assert.equal(promoted.status, 200, await promoted.text());
}

describe("First-run setup of a managed project whose app AntelopeJS Cloud refuses a volume", () => {
  const cloud = withEmptyProduction();

  it("fails the volume step with Cloud's answer, names the workspace's volume ceiling, deploys nothing and offers to apply again", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);

    const { checklist, warning } = await apply();

    assert.deepEqual(
      checklist.filter(({ step }) => step === "storage" || step === "deploy"),
      [
        {
          step: "storage",
          name: "production",
          outcome: "failed",
          status: 409,
          code: VOLUME_LIMIT,
        },
        {
          step: "deploy",
          name: "production",
          outcome: "skipped",
          after: "storage",
        },
      ],
    );
    assert.match(warning ?? "", WORKSPACE_CEILING);
    assert.doesNotMatch(warning ?? "", /own disk/);
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Now",
      "Waiting",
      "Waiting",
    ]);
    assert.deepEqual(await banner(), [
      "Applied, but not everything is in place",
      ["Choose environments", "Apply again"],
    ]);
    assert.deepEqual(
      (await lacksOnThePlan()).filter(([label]) =>
        /App volume|FILE_STORAGE_PATH/.test(label),
      ),
      [
        ["Production · App volume", "To attach"],
        ["Production · app · FILE_STORAGE_PATH", "Folder on the volume"],
      ],
    );
    assert.equal(held(cloud(), APP).FILE_STORAGE_PATH, undefined);
  });

  it("says the workspace's plan includes no volumes when Cloud refuses it for the tier", async () => {
    cloud().refuseVolumes(TIER_REFUSAL);

    const { warning } = await apply();

    assert.match(warning ?? "", NO_VOLUMES);
    assert.doesNotMatch(warning ?? "", WORKSPACE_CEILING);
  });

  it("refuses a publish to Production while its app has no volume", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);
    await apply();

    const published = await publishToProduction();

    assert.equal(published.status, 409, published.message);
    assert.equal(published.code, "environment_incomplete");
    assert.match(published.message ?? "", /the app's volume/);
  });

  it("heals a Production deployed without its volume: applying again once the ceiling is freed attaches it, points the files at it and lets the publish through", async () => {
    cloud().refuseVolumes(VOLUME_LIMIT);
    await apply();
    await deployAsItIs(cloud());
    cloud().refuseVolumes(null);

    const { warning } = await apply();

    assert.equal(warning, undefined);
    assert.equal(held(cloud(), APP).FILE_STORAGE_PATH, "/data/files");
    assert.deepEqual(await lacksOnThePlan(), []);
    assert.deepEqual(await steps(), [
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
      "Done",
    ]);
    const published = await publishToProduction();
    assert.equal(published.status, 202, published.message);
    assert.equal((await waitForJob()).status, "succeeded");
  });
});
