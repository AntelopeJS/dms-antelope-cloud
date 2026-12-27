import assert from "node:assert/strict";
import { SubscribeMessage } from "@antelopejs/interface-dms/realtime";
import { RESOURCES_TOPIC } from "../../resources/routes";
import {
  connectProject,
  eventually,
  withMockCloud,
} from "../helpers/connection";
import {
  localModule,
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import {
  postResourcesRoute,
  readBannerRoute,
  RUNNING_MONGODB,
} from "../helpers/resources";
import type { MockCloud } from "../mock-cloud";

const MODULES = {
  "antelope-cloud": localModule("."),
  mongodb: packageModule("@antelopejs/mongodb"),
};
const REFERENCE = /^POST \/api\/cloud\/services\/[^/]+\/variables\/references$/;
const PREVIEW_MONGODB = {
  ...RUNNING_MONGODB,
  serviceId: "svc-env-preview-mongodb",
  connectionVariable: "MONGO_URL",
};

function followed(cloud: MockCloud, key: string): unknown[][] {
  return cloud.variables.flatMap((variable) =>
    variable.kind === "wired" && variable.key === key
      ? [[variable.serviceId, variable.publisher, variable.publishedKey]]
      : [],
  );
}

function references(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => REFERENCE.test(request));
}

describe("Resources page connects the app to its databases", () => {
  const cloud = withMockCloud();

  afterEach(removeProjectConfig);

  it("creates the database, then makes the variable the envOverrides name follow the connection variable the database publishes, on every app of the environment", async () => {
    await writeProjectConfig(MODULES, {
      DATABASE_ADDRESS: "modules.mongodb.config.url",
    });
    await connectProject(cloud());

    const applied = await postResourcesRoute("/apply", "production");

    assert.equal(applied.status, 200, await applied.clone().text());
    assert.deepEqual(followed(cloud(), "DATABASE_ADDRESS"), [
      ["svc-production-web", "svc-env-production-mongodb", "MONGODB_URL"],
      ["svc-production-worker", "svc-env-production-mongodb", "MONGODB_URL"],
    ]);
    assert.equal(await readBannerRoute("/banner", "production"), null);
  });

  it("says a database the environment already runs is not connected, and connects it from the banner's action", async () => {
    await writeProjectConfig(MODULES, {
      MONGODB_URL: "modules.mongodb.config.url",
    });
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-preview", [PREVIEW_MONGODB]);

    const before = await readBannerRoute("/banner", "preview");
    const connected = await postResourcesRoute("/apply", "preview");
    const after = await readBannerRoute("/banner", "preview");

    assert.equal(
      before?.title,
      "MongoDB on preview isn't connected to the app",
    );
    assert.deepEqual(
      before?.actions?.map(({ label }) => label),
      ["Connect"],
    );
    assert.equal(connected.status, 200, await connected.clone().text());
    assert.deepEqual(
      followed(cloud(), "MONGODB_URL").filter(
        ([service]) => service === "svc-preview-web",
      ),
      [["svc-preview-web", "svc-env-preview-mongodb", "MONGO_URL"]],
    );
    assert.equal(after, null);
  });

  it("leaves a variable of that name a service already holds, by hand or following another service", async () => {
    await writeProjectConfig(MODULES, {
      MONGODB_URL: "modules.mongodb.config.url",
    });
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-production", [RUNNING_MONGODB]);
    const held = followed(cloud(), "MONGODB_URL");

    const banner = await readBannerRoute("/banner", "production");
    const applied = await postResourcesRoute("/apply", "production");

    assert.equal(banner, null);
    assert.equal(applied.status, 200);
    assert.deepEqual(references(cloud()), []);
    assert.deepEqual(followed(cloud(), "MONGODB_URL"), held);
  });

  it("has open pages list the database it created when AntelopeJS Cloud then fails to connect it", async () => {
    await writeProjectConfig(MODULES, {
      MONGODB_URL: "modules.mongodb.config.url",
    });
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => request.endsWith("/variables/references"),
      status: 503,
      code: null,
    });
    let announcements = 0;
    const unsubscribe = SubscribeMessage(RESOURCES_TOPIC, () => {
      announcements += 1;
    });

    const refused = await postResourcesRoute("/apply", "preview");
    await eventually(
      () => Promise.resolve(announcements),
      (count) => count > 0,
    );
    unsubscribe();

    assert.deepEqual([refused.status, announcements], [502, 1]);
  });

  it("names the envOverrides line to add when nothing feeds the module's address, and adds no variable", async () => {
    await writeProjectConfig(MODULES);
    await connectProject(cloud());
    cloud().setEnvironmentResources("env-preview", [PREVIEW_MONGODB]);

    const banner = await readBannerRoute("/banner", "preview");
    const applied = await postResourcesRoute("/apply", "preview");

    assert.equal(
      banner?.title,
      "Nothing carries the address of MongoDB into the app",
    );
    assert.match(
      banner?.description ?? "",
      /MONGODB_URL: "modules\.mongodb\.config\.url"/,
    );
    assert.equal(applied.status, 200);
    assert.deepEqual(references(cloud()), []);
  });
});
