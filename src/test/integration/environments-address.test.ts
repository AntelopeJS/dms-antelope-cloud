import assert from "node:assert/strict";
import { z } from "zod";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo, readRoute } from "../helpers/pages";
import {
  apiModule,
  PROJECT_MODULES,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { RUNNING_MONGODB } from "../helpers/resources";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const CLOSED = "env-closed";
const API_PORT = 5010;
const SERVICE_WRITE = /^(PUT|POST) \/api\/cloud\/services\//;

const dialogSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  blocked: z.boolean().optional(),
});

const rowsSchema = z.object({
  results: z.array(
    z.object({ _id: z.string(), address: z.string().nullable() }),
  ),
});

const refusalSchema = z.object({ message: z.string() });

async function linked(cloud: MockCloud, services: string[]): Promise<void> {
  await signIn(cloud);
  cloud.setEnvironments(PROJECT, [{ id: CLOSED, name: "preview", services }]);
  await postRoute("/project", { projectId: PROJECT });
}

function readDialog(): Promise<z.infer<typeof dialogSchema>> {
  return readRoute(
    "environments",
    `/address-dialog?environment=${CLOSED}`,
    dialogSchema,
  );
}

function giveAddress(): Promise<Response> {
  return postTo("environments", `/address?environment=${CLOSED}`);
}

async function refusalOf(response: Response): Promise<[number, string]> {
  const { message } = refusalSchema.parse(await response.json());
  return [response.status, englishText(message) ?? message];
}

function network(cloud: MockCloud): unknown[][] {
  return cloud
    .networkOf(PROJECT)
    .map(({ service, port, isPublic }) => [service, port, isPublic]);
}

function serviceWrites(cloud: MockCloud): string[] {
  return cloud.requests.filter((request) => SERVICE_WRITE.test(request));
}

describe("Environments page gives an environment its address", () => {
  const cloud = withMockCloud();

  afterEach(removeProjectConfig);

  it("says what opening does, then sets the API's port on the one app and opens it, a database of the environment left closed", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await linked(cloud(), ["app", "mongodb"]);
    cloud().setEnvironmentResources(CLOSED, [
      { ...RUNNING_MONGODB, serviceId: `svc-${CLOSED}-mongodb` },
    ]);

    const dialog = await readDialog();
    const given = await giveAddress();
    const { results } = await readRoute("environments", "/rows", rowsSchema);

    assert.equal(dialog.title, "Give Preview an address?");
    assert.match(
      dialog.description ?? "",
      /port 5010.*opens it to the internet/,
    );
    assert.notEqual(dialog.blocked, true);
    assert.equal(given.status, 200, await given.clone().text());
    assert.deepEqual(network(cloud()), [
      ["app", API_PORT, true],
      ["mongodb", null, false],
    ]);
    assert.equal(results[0].address, "https://acme-shop-preview.example.test");
  });

  it("refuses to pick the public service of an environment that runs two apps, and writes nothing", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await linked(cloud(), ["web", "worker"]);

    const refused = await refusalOf(await giveAddress());

    assert.deepEqual(refused, [
      409,
      "This environment runs no app service, or several, so this DMS cannot tell which one the internet should reach. Open the right one in AntelopeJS Cloud.",
    ]);
    assert.deepEqual(serviceWrites(cloud()), []);
  });

  it("blocks the dialog and refuses the opening when the config gives the API no port", async () => {
    await writeProjectConfig(PROJECT_MODULES);
    await linked(cloud(), ["app"]);

    const dialog = await readDialog();
    const refused = await refusalOf(await giveAddress());

    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["Preview can't get an address yet", true],
    );
    assert.deepEqual(refused, [
      409,
      "antelope.config.ts gives @antelopejs/api no http server with a port, so this DMS cannot tell which port the app answers on. Add one, then try again.",
    ]);
    assert.deepEqual(serviceWrites(cloud()), []);
  });

  it("refuses an environment the project does not have", async () => {
    await writeProjectConfig({ ...PROJECT_MODULES, api: apiModule(API_PORT) });
    await linked(cloud(), ["app"]);

    const refused = await refusalOf(
      await postTo("environments", "/address?environment=env-gone"),
    );

    assert.deepEqual(refused, [
      422,
      "AntelopeJS Cloud has no such environment in this project.",
    ]);
    assert.deepEqual(serviceWrites(cloud()), []);
  });
});
