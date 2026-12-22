import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import { withProjectModules } from "../helpers/project";
import {
  readBannerRoute,
  readCards,
  readResourcesRoute,
  RUNNING_MONGODB,
  RUNNING_REDIS,
} from "../helpers/resources";
import { z } from "zod";

describe("Resources page publish note", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("names the dependencies the next version needs on an environment, and says publishing does not create them", async () => {
    await connectProject(cloud());

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs 2 dependencies: MongoDB, Antelope Key-Value Store",
    );
    assert.equal(
      note?.description,
      "Detected from @antelopejs/mongodb, @antelopejs/redis in antelope.config.ts. They aren't running on production, and publishing does not create them: review the plan and apply it first.",
    );
    assert.equal(note?.size, "sm");
    assert.equal(note?.tone, "warning");
    assert.deepEqual(note?.actions, [
      {
        label: "Review plan",
        to: "/modules/antelope-cloud/resources?environment=production",
      },
    ]);
  });

  it("says on the page's banner that publishing does not create them", async () => {
    await connectProject(cloud());

    const banner = await readBannerRoute("/banner", "production");

    assert.equal(
      banner?.description,
      "Publishing does not create them: AntelopeJS Cloud creates them when you apply the plan. Review it and apply it before you publish.",
    );
  });

  it("names a single dependency in the singular", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs a dependency: Antelope Key-Value Store",
    );
  });

  it("answers nothing for an environment that gains no resource", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [
      RUNNING_MONGODB,
      RUNNING_REDIS,
    ]);

    assert.equal(await readBannerRoute("/publish-note", "production"), null);
    assert.equal(
      (await readCards("production")).some(
        ({ state }) => state === "To create",
      ),
      false,
    );
  });

  it("answers nothing for an environment the project does not list", async () => {
    await connectProject(cloud());

    assert.equal(await readBannerRoute("/publish-note", "staging"), null);
  });
});

describe("Resources page and the workspace token", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("sends the browser none of the answers' tokens", async () => {
    await connectProject(cloud());
    const [token] = cloud().tokens;
    const routes = [
      "/state",
      "/banner",
      "/environments",
      "/cards",
      "/derived",
      "/limits",
      "/plan-dialog",
      "/publish-note",
    ];

    const answers = await Promise.all(
      routes.map((route) =>
        readResourcesRoute(route, z.unknown(), "production").then((answer) =>
          JSON.stringify(answer),
        ),
      ),
    );

    assert.ok(token);
    assert.equal(
      answers.some((answer) => answer.includes(token)),
      false,
    );
  });
});
