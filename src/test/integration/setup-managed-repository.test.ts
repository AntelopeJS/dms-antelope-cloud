import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { withManagedConnection } from "../helpers/managed";
import { postTo, readRoute } from "../helpers/pages";
import { GITHUB_REPOSITORY, newGitHubRepository } from "../helpers/repository";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";

const OTHER_REPOSITORY = "acme/another-shop";
const LINK = `PUT /api/cloud/projects/${PROJECT}/repository`;
const READ_OF_PROJECT = `GET /api/cloud/projects/${PROJECT}`;

const itemsSchema = z.object({
  items: z.array(z.object({ label: z.string(), value: z.string() })),
});
const bannerSchema = z
  .object({
    title: z.string(),
    description: z.string().optional(),
    actions: z.array(z.unknown()).optional(),
  })
  .nullable();
const refusalSchema = z.object({ error: z.string(), message: z.string() });

describe("First-run setup of a managed project that builds another repository", () => {
  const cloud = withMockCloud();
  withManagedConnection();

  beforeEach(async () => {
    await newGitHubRepository();
    cloud().setEnvironments(PROJECT, [
      {
        id: "env-production",
        name: "production",
        services: ["app"],
        repository: OTHER_REPOSITORY,
      },
    ]);
  });

  it("stops at the Repository step and names both repositories, with no sign-in to offer", async () => {
    const { items } = await readRoute("setup", "/steps", itemsSchema);
    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.deepEqual(
      items.map(({ value }) => value),
      ["Done", "Done", "Now", "Waiting", "Waiting", "Waiting"],
    );
    assert.equal(banner?.title, "This project builds another repository");
    assert.match(
      banner?.description ?? "",
      new RegExp(`${OTHER_REPOSITORY}.*${GITHUB_REPOSITORY}.*console`),
    );
    assert.deepEqual(banner?.actions, []);
  });

  it("reads the project and its repository link, and nothing of the environments the plan would fill", async () => {
    const earlier = cloud().requests.length;

    await readRoute("setup", "/steps", itemsSchema);

    assert.deepEqual(cloud().requests.slice(earlier).sort(), [
      READ_OF_PROJECT,
      `${READ_OF_PROJECT}/repository`,
    ]);
  });

  it("refuses the apply without linking the repository, which Cloud keeps to the workspace's members", async () => {
    const applied = await postTo("setup", "/apply");
    const { error, message } = refusalSchema.parse(await applied.json());

    assert.deepEqual([applied.status, error], [409, "repository_mismatch"]);
    assert.match(englishText(message) ?? "", /another repository/);
    assert.equal(cloud().requests.includes(LINK), false);
    assert.equal(cloud().linkedRepository(PROJECT), null);
    assert.deepEqual(
      cloud()
        .servicesOf(PROJECT)
        .map(({ service }) => service),
      ["app"],
    );
  });
});
