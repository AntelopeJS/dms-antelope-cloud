import assert from "node:assert/strict";
import {
  connectProject,
  postRoute,
  signIn,
  withMockCloud,
} from "../helpers/connection";
import { withProjectModules } from "../helpers/project";
import {
  readBannerRoute,
  readCards,
  readResourcesRoute,
  RUNNING_MONGODB,
  RUNNING_REDIS,
} from "../helpers/resources";
import { z } from "zod";

const READ_PROJECT = "GET /api/cloud/projects/prj-acme-shop";
const PRODUCTION = `${READ_PROJECT}/environments/env-production`;
const READ_PLAN = `${PRODUCTION.replace("GET", "POST")}/resource-plan`;

describe("Resources page publish note", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("names the dependencies the next version needs on an environment, and says publishing does not create them", async () => {
    await connectProject(cloud());

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs 2 dependencies: MongoDB, Redis",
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

    assert.equal(note?.title, "This version needs a dependency: Redis");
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

  it("reads the project and the plan from AntelopeJS Cloud, and nothing else", async () => {
    await connectProject(cloud());
    const { length } = cloud().requests;

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs 2 dependencies: MongoDB, Redis",
    );
    assert.deepEqual(cloud().requests.slice(length), [READ_PROJECT, READ_PLAN]);
  });

  it("names the environment a request gives by id, and the first of the project when it gives none", async () => {
    await connectProject(cloud());

    const byId = await readBannerRoute("/publish-note", "env-production");
    const first = await readBannerRoute("/publish-note");

    assert.match(byId?.description ?? "", / running on production, /);
    assert.match(first?.description ?? "", / running on preview, /);
  });

  it("still shows when AntelopeJS Cloud cannot give the environment's variables", async () => {
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => request === `${PRODUCTION}/variables`,
      status: 503,
      code: null,
    });

    const note = await readBannerRoute("/publish-note", "production");

    assert.equal(
      note?.title,
      "This version needs 2 dependencies: MongoDB, Redis",
    );
  });

  it("answers nothing when AntelopeJS Cloud does not give the project or the plan", async () => {
    await connectProject(cloud());

    for (const failing of [READ_PROJECT, READ_PLAN]) {
      for (const status of [403, 404, 503]) {
        cloud().failRequests({
          when: (request) => request === failing,
          status,
          code: null,
        });
        assert.equal(
          await readBannerRoute("/publish-note", "production"),
          null,
          `${failing} answered ${status}`,
        );
      }
    }
  });

  it("answers nothing without a sign-in, without a project, and once the sign-in is revoked", async () => {
    assert.equal(await readBannerRoute("/publish-note", "production"), null);

    await signIn(cloud());
    assert.equal(await readBannerRoute("/publish-note", "production"), null);

    await postRoute("/project", { projectId: "prj-acme-shop" });
    assert.ok(await readBannerRoute("/publish-note", "production"));

    cloud().revokeTokens();
    assert.equal(await readBannerRoute("/publish-note", "production"), null);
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
