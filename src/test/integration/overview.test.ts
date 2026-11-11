import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { readRoute } from "../helpers/pages";
import { newGitHubRepository, newRepository } from "../helpers/repository";
import type { MockEnvironmentInput } from "../mock-cloud";

const PROJECT = "prj-acme-shop";

const PIPELINE: MockEnvironmentInput[] = [
  {
    id: "env-preview",
    name: "preview",
    branch: "env/preview",
    serving: { number: 3, commit: "3f9c2e14b8d07a6e5c1f2a9b0d3e4f5a6b7c8d9e" },
    services: ["web"],
  },
  {
    id: "env-production",
    name: "production",
    branch: "env/production",
    isProtected: true,
    serving: { number: 2, commit: "a71d09b2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f1a3" },
    services: ["web", "worker"],
  },
];

const bannerSchema = z
  .object({ title: z.string(), description: z.string().optional() })
  .nullable();

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string().optional(),
      eyebrow: z.string().optional(),
      value: z.unknown(),
      detail: z.unknown().optional(),
      detailTone: z.string().optional(),
    }),
  ),
});

async function readItems(
  route: string,
): Promise<z.infer<typeof itemsSchema>["items"]> {
  return (await readRoute("overview", route, itemsSchema)).items;
}

describe("Overview page", () => {
  const cloud = withMockCloud();

  it("asks a workspace that is not signed in to connect, and reads nothing from AntelopeJS Cloud", async () => {
    const state = await readRoute(
      "overview",
      "/state",
      z.object({ connected: z.boolean() }),
    );

    assert.deepEqual(state, { connected: false });
    assert.equal(await readRoute("overview", "/banner", bannerSchema), null);
    assert.deepEqual(await readItems("/pipeline"), []);
    assert.deepEqual(cloud().requests, []);
  });

  it("asks a signed-in workspace without a project to put it online", async () => {
    await signIn(cloud());

    const banner = await readRoute("overview", "/banner", bannerSchema);

    assert.equal(
      banner?.title,
      "Put this project online with AntelopeJS Cloud",
    );
  });

  it("sums up the project and shows what each stage of the pipeline serves", async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, PIPELINE);

    const summary = await readItems("/summary");
    const pipeline = await readItems("/pipeline");

    assert.deepEqual(
      summary.map(({ label, value }) => [label, value]),
      [
        ["Workspace", "Acme"],
        ["Project", "acme-shop"],
        ["Region", "eu-central"],
        ["Repository", "acme/acme-shop"],
      ],
    );
    assert.deepEqual(
      pipeline.map(({ eyebrow, value }) => [eyebrow, value]),
      [
        ["01 · Preview", "#3 · 3f9c2e1"],
        ["02 · Production", "#2 · a71d09b"],
      ],
    );
    assert.equal(await readRoute("overview", "/banner", bannerSchema), null);
    assert.equal(await readRoute("overview", "/hint", bannerSchema), null);
  });

  it("shows a failed build beside the version that kept the traffic", async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, PIPELINE);
    cloud().failNextBuild();
    cloud().push("env/production", "1".repeat(40));

    const production = (await readItems("/pipeline"))[1];

    assert.deepEqual(
      [production.value, production.detail, production.detailTone],
      ["#2 · a71d09b", "#3 failed · #2 keeps the traffic", "error"],
    );
  });

  it("hints at a Staging environment when the project has one environment", async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: PROJECT });
    cloud().setEnvironments(PROJECT, [
      { id: "env-production", name: "production", isProtected: true },
    ]);

    const hint = await readRoute("overview", "/hint", bannerSchema);

    assert.equal(
      hint?.description,
      "Production receives publishes directly. Add a Staging environment to check a version before it goes live.",
    );
  });

  it("reads the GitHub origin of the repository the module publishes as a remote AntelopeJS Cloud builds", async () => {
    await newGitHubRepository();

    const remote = await readRoute(
      "overview",
      "/remote",
      z.object({ remote: z.boolean() }),
    );

    assert.deepEqual(remote, { remote: true });
  });

  it("asks for a GitHub remote when the repository the module publishes has its origin elsewhere", async () => {
    await newRepository();

    const remote = await readRoute(
      "overview",
      "/remote",
      z.object({ remote: z.boolean() }),
    );

    assert.deepEqual(remote, { remote: false });
  });
});
