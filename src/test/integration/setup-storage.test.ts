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

const API_PORT = 5010;
const STARTER_MODULES = {
  ...PROJECT_MODULES,
  api: apiModule(API_PORT),
  "file-storage-local": packageModule("@antelopejs/file-storage-local"),
};
const STORAGE_OVERRIDES = {
  FILE_STORAGE_PATH: "modules.file-storage-local.config.storagePath",
};
const NEEDS_VOLUME =
  /can't start.*persistent, writable volume.*FILE_STORAGE_PATH to a folder on it/;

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

const answerSchema = z.object({
  checklist: z.array(z.object({ step: z.string() }).passthrough()),
  warning: z.string().optional(),
});

async function planNewProject(): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
}

async function storageItem() {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  return items.find(({ label }) => label === "Storage");
}

describe("First-run setup tells when the app needs a volume for its files", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);
  afterEach(removeProjectConfig);

  it("plans a project whose app keeps files on its disk with a Storage line that says it needs a volume, and says it again once applied", async () => {
    await writeProjectConfig(STARTER_MODULES, STORAGE_OVERRIDES);
    await signIn(cloud());
    await planNewProject();

    const planned = await storageItem();
    const applied = await postTo("setup", "/apply");
    const { checklist, warning } = answerSchema.parse(await applied.json());

    assert.deepEqual(
      [planned?.value, planned?.tone],
      ["Needs a volume", "warning"],
    );
    assert.match(planned?.detail ?? "", NEEDS_VOLUME);
    assert.deepEqual(
      checklist.filter(({ step }) => step === "storage"),
      [{ step: "storage", outcome: "needs_volume", key: "FILE_STORAGE_PATH" }],
    );
    assert.match(warning ?? "", NEEDS_VOLUME);
  });

  it("plans no Storage line for a project that keeps no files on its app's disk", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject();

    assert.equal(await storageItem(), undefined);
  });
});
