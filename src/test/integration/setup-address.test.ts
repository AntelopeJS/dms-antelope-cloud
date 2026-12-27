import assert from "node:assert/strict";
import { SubscribeMessage } from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { PROJECT_TOPICS } from "../../connection/announce";
import { eventually, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  PROJECT_MODULES,
  writeProjectConfig,
  removeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-blog";
const LINKED = "prj-acme-shop";
const API_PORT = 5010;
const SERVICE_WRITE = /^(PUT|POST) \/api\/cloud\/services\//;
const CREATE_STAGE = `POST /api/cloud/projects/${PROJECT}/environments`;

const answerSchema = z.object({
  checklist: z.array(
    z.object({ step: z.string(), outcome: z.string() }).passthrough(),
  ),
  warning: z.string().optional(),
});

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
    }),
  ),
});

const bannerSchema = z
  .object({ title: z.string(), description: z.string().optional() })
  .nullable();

const refusalSchema = z.object({ message: z.string() });

async function planNewProject(staging: boolean): Promise<void> {
  await postTo("setup", "/plan/new-project", {
    slug: "acme-blog",
    region: "eu-central",
  });
  await postTo("setup", "/plan/stages", { preview: false, staging });
}

async function apply(): Promise<z.infer<typeof answerSchema>> {
  const applied = await postTo("setup", "/apply");
  assert.equal(applied.status, 200, await applied.clone().text());
  return answerSchema.parse(await applied.json());
}

async function addressItem(): Promise<[string, string | undefined]> {
  const { items } = await readRoute("setup", "/plan", itemsSchema);
  const item = items.find(({ label }) => label === "Address");
  return [item?.value ?? "no Address item", item?.tone];
}

function addressOutcomes(
  checklist: z.infer<typeof answerSchema>["checklist"],
): unknown[][] {
  return checklist
    .filter(({ step }) => step === "address")
    .map(({ name, port, outcome }) => [name, port, outcome]);
}

/** How each service that builds from a repository is reached: the databases the plan adds are not the app. */
function network(cloud: MockCloud, projectId = PROJECT): unknown[][] {
  const services = cloud.servicesOf(projectId);
  return cloud
    .networkOf(projectId)
    .filter((_, index) => services[index].repository !== null)
    .map(({ environment, port, isPublic }) => [environment, port, isPublic]);
}

function serviceWrites(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => SERVICE_WRITE.test(request));
}

describe("First-run setup gives the app of a new project its address", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);
  afterEach(removeProjectConfig);

  it("opens Production on the API's port before it creates the stage, so both answer on an address", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject(true);

    const planned = await addressItem();
    const { checklist, warning } = await apply();
    const requests = [...cloud().requests];
    const opened = requests.findIndex((request) =>
      /^PUT .*\/network$/.test(request),
    );

    assert.deepEqual(planned, [`Public on port ${API_PORT}`, undefined]);
    assert.equal(warning, undefined);
    assert.deepEqual(addressOutcomes(checklist), [
      ["production", API_PORT, "opened"],
      ["staging", undefined, "existing"],
    ]);
    assert.deepEqual(network(cloud()), [
      ["production", API_PORT, true],
      ["staging", API_PORT, true],
    ]);
    assert.deepEqual(
      cloud()
        .environmentsOf(PROJECT)
        .map(({ url }) => url !== null),
      [true, true],
    );
    assert.ok(opened !== -1 && opened < requests.indexOf(CREATE_STAGE));
  });

  it("leaves an app that has its address as it is on a later apply, whatever port the config names by then", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject(false);
    await apply();
    const written = serviceWrites(cloud()).length;
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(6000) });

    const { checklist } = await apply();

    assert.deepEqual(addressOutcomes(checklist), [
      ["production", undefined, "existing"],
    ]);
    assert.equal(serviceWrites(cloud()).length, written);
    assert.deepEqual(network(cloud()), [["production", API_PORT, true]]);
  });

  it("says another service holds the address when AntelopeJS Cloud refuses the opening, and opens it once it is free", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject(false);
    cloud().refuseExposure("cloud.errors.settings.subdomain_taken");

    const refused = await postTo("setup", "/apply");
    const { message } = refusalSchema.parse(await refused.json());
    const closed = network(cloud());
    cloud().refuseExposure(null);
    const { checklist } = await apply();

    assert.deepEqual(
      [refused.status, englishText(message)],
      [
        409,
        "Another service already holds the address this app would get. Rename one of them in AntelopeJS Cloud, then try again.",
      ],
    );
    assert.deepEqual(closed, [["production", API_PORT, false]]);
    assert.deepEqual(addressOutcomes(checklist), [
      ["production", API_PORT, "opened"],
    ]);
    assert.deepEqual(network(cloud()), [["production", API_PORT, true]]);
  });

  for (const [title, modules, value, note] of [
    [
      "a config that gives the API no port",
      PROJECT_MODULES,
      "No port found",
      "The app has no address yet: antelope.config.ts gives @antelopejs/api no http server with a port. Add one and apply the plan again.",
    ],
    [
      "a port AntelopeJS Cloud does not run apps on",
      { ...PROJECT_MODULES, api: apiModule(80) },
      "Port out of range",
      "The app has no address yet: AntelopeJS Cloud runs apps on ports 1024 to 65535. Change the API's port in antelope.config.ts and apply the plan again.",
    ],
  ] as const) {
    it(`applies the plan with ${title}, sends AntelopeJS Cloud no port, and says the app has no address`, async () => {
      await writeProjectConfig(modules);
      await signIn(cloud());
      await planNewProject(false);

      const planned = await addressItem();
      const { checklist, warning } = await apply();
      const done = await readRoute("setup", "/step", bannerSchema);

      assert.deepEqual(planned, [value, "warning"]);
      assert.equal(warning, note);
      assert.equal(done?.description, note);
      assert.deepEqual(serviceWrites(cloud()), []);
      assert.deepEqual(network(cloud()), [["production", null, false]]);
      assert.equal(
        checklist.some(({ step }) => step === "address"),
        true,
      );
    });
  }

  it("leaves a project the plan links as it is: no port, no address, no line about it", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    cloud().setEnvironments(LINKED, [
      { id: "env-closed", name: "production", services: ["app"] },
    ]);
    await postTo("setup", "/plan/existing-project", { projectId: LINKED });

    const planned = await addressItem();
    const { checklist } = await apply();

    assert.deepEqual(planned, ["no Address item", undefined]);
    assert.deepEqual(addressOutcomes(checklist), []);
    assert.deepEqual(serviceWrites(cloud()), []);
    assert.deepEqual(network(cloud(), LINKED), [["production", null, false]]);
  });
});

describe("First-run setup apply that stops midway", () => {
  const cloud = withMockCloud();

  beforeEach(newGitHubRepository);
  afterEach(removeProjectConfig);

  it("has open pages read what it created before it stopped", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await signIn(cloud());
    await planNewProject(false);
    cloud().refuseExposure("cloud.errors.settings.subdomain_taken");
    let announcements = 0;
    const unsubscribe = SubscribeMessage(PROJECT_TOPICS[1], () => {
      announcements += 1;
    });

    const refused = await postTo("setup", "/apply");
    await eventually(
      () => Promise.resolve(announcements),
      (count) => count > 0,
    );
    unsubscribe();

    assert.deepEqual([refused.status, announcements], [409, 1]);
  });
});
