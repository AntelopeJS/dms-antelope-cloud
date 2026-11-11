import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import { newGitHubRepository } from "../helpers/repository";

const PUBLISHED =
  "This DMS already publishes a project: disconnect it on the Connection page first.";

const itemsSchema = z.object({
  items: z.array(z.object({ label: z.string(), value: z.string() })),
});
const bannerSchema = z.object({ title: z.string() }).nullable();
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
