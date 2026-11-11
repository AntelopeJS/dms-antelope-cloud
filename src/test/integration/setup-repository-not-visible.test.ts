import assert from "node:assert/strict";
import { z } from "zod";
import { signIn, withMockCloud } from "../helpers/connection";
import { postTo, readRoute } from "../helpers/pages";
import { GITHUB_REPOSITORY, newGitHubRepository } from "../helpers/repository";
import { DEFAULT_GRANTED_REPOSITORIES } from "../mock-cloud-environments";

const PROJECT = { slug: "acme-blog", region: "eu-central" };
const PLAN = "Review the plan, then apply it";
const NOT_VISIBLE = `AntelopeJS Cloud can't see ${GITHUB_REPOSITORY}`;

const bannerSchema = z
  .object({
    title: z.string(),
    tone: z.string().optional(),
    actions: z.array(z.object({ label: z.string() })).optional(),
  })
  .nullable();

async function step(): Promise<z.infer<typeof bannerSchema>> {
  return readRoute("setup", "/step", bannerSchema);
}

async function apply(): Promise<number> {
  return (await postTo("setup", "/apply")).status;
}

describe("First-run setup, a repository AntelopeJS Cloud cannot see", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);

  it("keeps saying how to give access after the refused apply, with the plan's two actions", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", PROJECT);
    const planned = await step();
    cloud().grantRepositories([]);

    const refused = await apply();
    const notice = await step();

    assert.deepEqual(
      [
        planned?.title,
        refused,
        notice?.title,
        notice?.tone,
        notice?.actions?.map(({ label }) => label),
      ],
      [
        PLAN,
        422,
        NOT_VISIBLE,
        "warning",
        ["Choose environments", "Apply plan"],
      ],
    );
  });

  it("drops the notice when the project is planned again, and shows it again when the apply is refused again", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", PROJECT);
    cloud().grantRepositories([]);
    await apply();

    await postTo("setup", "/plan/new-project", PROJECT);
    const plannedAgain = (await step())?.title;
    await apply();
    const refusedAgain = (await step())?.title;

    assert.deepEqual([plannedAgain, refusedAgain], [PLAN, NOT_VISIBLE]);
  });

  it("drops the notice once an apply gets past the repository", async () => {
    await signIn(cloud());
    await postTo("setup", "/plan/new-project", PROJECT);
    cloud().grantRepositories([]);
    await apply();
    cloud().grantRepositories(DEFAULT_GRANTED_REPOSITORIES);

    const applied = await apply();
    const done = (await step())?.title;

    assert.deepEqual(
      [applied, done],
      [200, "acme-blog is ready on AntelopeJS Cloud"],
    );
  });
});
