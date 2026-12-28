import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { writesOf } from "../helpers/managed-production";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  packageModule,
  removeProjectConfig,
  withProjectModules,
  writeProjectConfig,
} from "../helpers/project";
import {
  PUBLISH_REQUEST,
  requestPublish,
  waitForJob,
} from "../helpers/publishing";
import { newGitHubRepository, writeFiles } from "../helpers/repository";

const PUBLISHED =
  "This DMS already publishes a project: disconnect it on the Connection page first.";

const LINKED = "prj-acme-shop";

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      detail: z.string().optional(),
    }),
  ),
});
const bannerSchema = z.object({ title: z.string() }).nullable();
const dialogSchema = z.object({
  title: z.string(),
  blocked: z.boolean().optional(),
});
const refusalSchema = z.object({ message: z.string() });

async function applyNewProject(): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  const applied = await postTo("setup", "/apply");
  if (!applied.ok) throw new Error(`Apply answered ${applied.status}`);
}

async function refusalText(response: Response): Promise<[number, string]> {
  const { message } = refusalSchema.parse(await response.json());
  return [response.status, englishText(message) ?? message];
}

describe("First-run setup, once the plan is applied", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("reads the plan as not applied once the Connection page publishes another project", async () => {
    await signIn(cloud());
    await applyNewProject();

    await postRoute("/project", { projectId: "prj-acme-shop" });
    const steps = (await readRoute("setup", "/steps", itemsSchema)).items;
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      steps.map(({ value }) => value),
      ["Done", "Done", "Done", "Now", "Waiting", "Waiting"],
    );
    assert.equal(banner?.title, "Review the plan, then apply it");
  });

  it("asks to sign in again once AntelopeJS Cloud revoked the sign-in, instead of applying again", async () => {
    await signIn(cloud());
    await applyNewProject();
    cloud().revokeTokens();

    const steps = (await readRoute("setup", "/steps", itemsSchema)).items;
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      steps.map(({ value }) => value),
      ["Now", "Waiting", "Waiting", "Waiting", "Waiting", "Waiting"],
    );
    assert.equal(banner?.title, "Your AntelopeJS Cloud sign-in was revoked");
    assert.equal(steps[1].detail, "prj-acme-blog");
    assert.match(
      steps[3].detail ?? "",
      /did not answer, so what the environments hold is not confirmed/,
    );
  });

  it("refuses to plan another project while the DMS publishes one, and keeps the applied plan", async () => {
    await signIn(cloud());
    await applyNewProject();

    const refused = [
      await postTo("setup", "/plan/new-project", {
        slug: "acme-news",
        region: "eu-central",
      }),
      await postTo("setup", "/plan/existing-project", {
        projectId: "prj-acme-shop",
      }),
    ];
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(await Promise.all(refused.map(refusalText)), [
      [409, PUBLISHED],
      [409, PUBLISHED],
    ]);
    assert.equal(banner?.title, "acme-blog is ready on AntelopeJS Cloud");
  });
});

describe("First-run setup of a project chosen on the Connection page", () => {
  const cloud = withMockCloud();
  withProjectModules();

  beforeEach(newGitHubRepository);

  it("lets the owner choose the stages, and adds them when the plan is applied", async () => {
    await signIn(cloud());
    cloud().setEnvironments(LINKED, [
      { id: "env-production", name: "production", isProtected: true },
    ]);
    await postRoute("/project", { projectId: LINKED });

    const dialog = await readRoute("setup", "/stages-dialog", dialogSchema);
    const planned = await postTo("setup", "/plan/stages", {
      preview: false,
      staging: true,
    });
    const applied = await postTo("setup", "/apply");

    assert.deepEqual(dialog, { title: "Environments" });
    assert.deepEqual([planned.status, applied.status], [200, 200]);
    assert.deepEqual(
      cloud()
        .environmentsOf(LINKED)
        .map(({ name }) => name),
      ["production", "staging"],
    );
  });
});

describe("First-run setup of a project the Connection page links over a plan to create one", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    const repository = await newGitHubRepository();
    await writeFiles(repository.path, { "pages/quotes.ts": "quotes\n" });
    await writeProjectConfig({
      mongodb: packageModule("@antelopejs/mongodb"),
      api: apiModule(5010),
    });
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", {
      slug: "acme-blog",
      region: "eu-central",
    });
    await postRoute("/project", { projectId: "prj-acme-shop" });
  });
  afterEach(removeProjectConfig);

  it("publishes to the linked project without checking it for what a created one gets", async function () {
    this.timeout(30_000);
    const started = await requestPublish(PUBLISH_REQUEST);

    assert.equal(started.status, 202, started.refusal?.message);
    assert.equal((await waitForJob()).status, "succeeded");
  });

  it("keeps the services of the linked project when the plan is applied", async () => {
    const applied = await postTo("setup", "/apply");

    assert.equal(applied.status, 200);
    assert.deepEqual(writesOf(cloud()), []);
  });
});
