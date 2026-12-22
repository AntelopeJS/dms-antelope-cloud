import assert from "node:assert/strict";
import { connectProject, withMockCloud } from "../helpers/connection";
import {
  packageModule,
  PROJECT_MODULES,
  withProjectModules,
  writeProjectConfig,
} from "../helpers/project";
import {
  readBannerRoute,
  readCards,
  readEnvironments,
  readGuard,
  readRows,
  RUNNING_MONGODB,
} from "../helpers/resources";

const VARIABLES_PAGE = "/modules/antelope-cloud/variables";

describe("Resources page cards", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("shows a database to create with the figures Cloud gives and the module that needs it", async () => {
    await connectProject(cloud());

    const cards = await readCards("production");

    assert.deepEqual(
      cards.find(({ title }) => title === "Antelope Key-Value Store"),
      {
        title: "Antelope Key-Value Store",
        state: "To create",
        stateTone: "warning",
        iconTone: "warning",
        description: "single node · 1 instance · 1 GB volume",
        readout: [
          "REDIS_URL",
          "No backups",
          "€1.20 – €2.40 / month",
          "Serves @antelopejs/redis",
        ],
        to: VARIABLES_PAGE,
      },
    );
  });

  it("shows a database that runs as running, first, and the one still to create after it", async () => {
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);

    const cards = await readCards("production");

    assert.deepEqual(
      cards.map(({ title, state, stateTone }) => [title, state, stateTone]),
      [
        ["MongoDB", "Running", "success"],
        ["Antelope Key-Value Store", "To create", "warning"],
        ["PostgreSQL", "Not available", "error"],
      ],
    );
    assert.equal(cards[0].readout[1], "Backed up off the cluster");
  });

  it("says a database Cloud does not run is not available and to point the app elsewhere", async () => {
    await connectProject(cloud());

    const cards = await readCards("production");

    assert.deepEqual(
      cards.find(({ title }) => title === "PostgreSQL"),
      {
        title: "PostgreSQL",
        state: "Not available",
        stateTone: "error",
        iconTone: "error",
        description:
          "AntelopeJS Cloud does not run it yet. Point the app to a database you run elsewhere.",
        readout: ["Serves @antelopejs/postgres"],
        to: VARIABLES_PAGE,
      },
    );
  });

  it("names the tier a database needs when the workspace's plan lacks it", async () => {
    await writeProjectConfig({
      ...PROJECT_MODULES,
      mysql: packageModule("@antelopejs/mysql"),
    });
    await connectProject(cloud());
    cloud().setTier("hobby");

    const cards = await readCards("production");

    assert.deepEqual(
      cards.find(({ title }) => title === "MySQL"),
      {
        title: "MySQL",
        state: "Not on your plan",
        stateTone: "error",
        iconTone: "error",
        description:
          "AntelopeJS Cloud runs it, but your plan does not include it.",
        readout: ["Serves @antelopejs/mysql", "Needs the pro plan or above"],
        to: VARIABLES_PAGE,
      },
    );
  });

  it("shows no card while the sign-in is revoked", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();

    assert.deepEqual(await readCards("production"), []);
    assert.equal((await readGuard("production")).ready, false);
  });
});

describe("Resources page environment choice", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("reads the first environment the project lists when the request names none", async () => {
    await connectProject(cloud());

    const rows = await readRows("/limits");

    assert.deepEqual(rows[0], {
      label: "Environment",
      value: "preview",
    });
  });

  it("reads the environment a request names by name, and by id", async () => {
    await connectProject(cloud());

    const byName = await readRows("/limits", "production");
    const byId = await readRows("/limits", "env-production");

    assert.equal(byName[0].value, "production");
    assert.equal(byId[0].value, "production");
  });

  it("keeps the environments on screen for an environment the project does not list", async () => {
    await connectProject(cloud());

    const guard = await readGuard("staging");
    const banner = await readBannerRoute("/banner", "staging");
    const environments = await readEnvironments("staging");

    assert.equal(guard.ready, true);
    assert.equal(banner?.title, "No environment named staging");
    assert.deepEqual(
      environments.map(({ title }) => title),
      ["preview", "production"],
    );
  });

  it("answers missing for a project without any environment, whatever the request names", async () => {
    await connectProject(cloud());
    cloud().setProjects([
      {
        id: "prj-acme-shop",
        slug: "acme-shop",
        status: "active",
        region: "eu-central",
        environments: [],
      },
    ]);

    const none = await readGuard();
    const named = await readGuard("production");
    const banner = await readBannerRoute("/banner", "production");

    assert.equal(none.ready, false);
    assert.equal(none.emptyState?.title, "This project has no environment");
    assert.equal(named.emptyState?.title, "This project has no environment");
    assert.equal(banner, null);
  });
});
