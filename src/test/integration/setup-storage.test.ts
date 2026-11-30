import assert from "node:assert/strict";
import { z } from "zod";
import { signIn, withMockCloud } from "../helpers/connection";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { readRoute as readVariablesRoute } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-blog";
const API_PORT = 5010;
const MOUNT_PATH = "/data/files";
const STARTER_MODULES = {
  ...PROJECT_MODULES,
  api: apiModule(API_PORT),
  "file-storage-local": packageModule("@antelopejs/file-storage-local"),
};
const STORAGE_OVERRIDES = {
  FILE_STORAGE_PATH: "modules.file-storage-local.config.storagePath",
};
const VOLUME_LIMIT = "cloud.errors.limits.volumes_per_workspace";
const TIER_REFUSAL = "cloud.errors.settings.tier.storage";

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
      detail: z.string().optional(),
    }),
  ),
});

const dialogSchema = z.object({
  impact: z.array(z.object({ label: z.string() })).default([]),
});

/** The lines of the Variables action's dialog for Production. */
async function decidedLines(cloud: MockCloud): Promise<string[]> {
  const [production] = cloud.environmentsOf(PROJECT);
  const { impact } = await readVariablesRoute(
    `/decided-dialog?environment=${production.id}`,
    dialogSchema,
  );
  return impact.map(({ label }) => label);
}

const answerSchema = z.object({
  checklist: z.array(z.object({ step: z.string() }).passthrough()),
  warning: z.string().optional(),
});

async function planNewProject(staging: boolean): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  await postTo("setup", "/plan/stages", { preview: false, staging });
}

async function storageItem() {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  return items.find(({ label }) => label === "Storage");
}

async function apply(): Promise<z.infer<typeof answerSchema>> {
  const applied = await postTo("setup", "/apply");
  assert.equal(applied.status, 200, await applied.clone().text());
  return answerSchema.parse(await applied.json());
}

function storageSteps(
  checklist: z.infer<typeof answerSchema>["checklist"],
): unknown[] {
  return checklist.filter(({ step }) => step === "storage");
}

function volumes(cloud: MockCloud): unknown[][] {
  return cloud
    .volumesOf(PROJECT)
    .map(({ environment, service, volume }) => [
      environment,
      service,
      volume?.mountPath ?? null,
    ]);
}

describe("First-run setup gives the app a volume for the files it keeps on its disk", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);
  afterEach(removeProjectConfig);

  it("plans the volume, attaches it to Production's app before the stage copies it, and says nothing is left", async () => {
    await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
    await signIn(cloud());
    await planNewProject(true);

    const planned = await storageItem();
    const { checklist, warning } = await apply();

    assert.equal(planned?.value, `Volume at ${MOUNT_PATH}`);
    assert.equal(planned?.tone, undefined);
    assert.match(
      planned?.detail ?? "",
      /The Variables page then sets FILE_STORAGE_PATH to it/,
    );
    assert.deepEqual(storageSteps(checklist), [
      {
        step: "storage",
        name: "production",
        outcome: "attached",
        mountPath: MOUNT_PATH,
      },
      {
        step: "storage",
        name: "staging",
        outcome: "existing",
        mountPath: MOUNT_PATH,
      },
    ]);
    assert.equal(warning, undefined);
    assert.deepEqual(volumes(cloud()), [
      ["production", "app", MOUNT_PATH],
      ["staging", "app", MOUNT_PATH],
    ]);
  });

  it("attaches nothing again on a later apply", async () => {
    await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
    await signIn(cloud());
    await planNewProject(false);
    await apply();

    const { checklist } = await apply();

    assert.deepEqual(storageSteps(checklist), [
      {
        step: "storage",
        name: "production",
        outcome: "existing",
        mountPath: MOUNT_PATH,
      },
    ]);
    assert.equal(
      cloud().requests.filter((request) => request.endsWith("/volumes")).length,
      1,
    );
  });

  for (const refusal of [VOLUME_LIMIT, TIER_REFUSAL]) {
    it(`goes on when the workspace's plan refuses the volume with ${refusal}, and says its files are not kept across deployments`, async () => {
      await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
      await signIn(cloud());
      cloud().refuseVolumes(refusal);
      await planNewProject(false);

      const { checklist, warning } = await apply();

      assert.deepEqual(storageSteps(checklist), [
        {
          step: "storage",
          name: "production",
          outcome: "not_on_plan",
          key: "FILE_STORAGE_PATH",
        },
      ]);
      assert.match(
        warning ?? "",
        /The app of Production has no volume for its files: your plan includes no more\. It starts on its own disk, so its files are not kept across deployments/,
      );
      assert.deepEqual(volumes(cloud()), [["production", "app", null]]);
    });
  }

  it("warns, before and after the apply, of a project no variable of which points its files at the volume", async () => {
    await writeProjectConfig(STARTER_MODULES, {});
    await signIn(cloud());
    await planNewProject(false);

    const planned = await storageItem();
    const { warning } = await apply();

    assert.deepEqual(
      [planned?.value, planned?.tone],
      ["No variable for its folder", "warning"],
    );
    assert.match(
      warning ?? "",
      /No envOverrides variable feeds the storagePath of @antelopejs\/file-storage-local.*can't start in production/,
    );
  });

  it("plans no Storage line and attaches no volume for a project that keeps no files on its app's disk", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject(false);

    const planned = await storageItem();
    const { checklist } = await apply();

    assert.equal(planned, undefined);
    assert.deepEqual(storageSteps(checklist), []);
    assert.deepEqual(volumes(cloud()), [["production", "app", null]]);
  });
});

describe("Variables page points the app's files at its volume", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);
  afterEach(removeProjectConfig);

  it("sets FILE_STORAGE_PATH to the folder the volume is mounted at once the plan is applied", async () => {
    await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
    await signIn(cloud());
    await planNewProject(false);
    await apply();

    const lines = await decidedLines(cloud());

    assert.ok(
      lines.includes(`app · FILE_STORAGE_PATH: ${MOUNT_PATH}`),
      JSON.stringify(lines),
    );
  });

  it("leaves FILE_STORAGE_PATH as one the app needs a volume for while it has none", async () => {
    await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
    await signIn(cloud());
    cloud().refuseVolumes(VOLUME_LIMIT);
    await planNewProject(false);
    await apply();

    const lines = await decidedLines(cloud());

    assert.ok(
      lines.some((label) =>
        label.startsWith(
          "app · FILE_STORAGE_PATH: the app can't start until this names a folder on a persistent, writable volume",
        ),
      ),
      JSON.stringify(lines),
    );
  });
});
