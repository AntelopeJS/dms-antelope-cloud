import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { connectProject, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo } from "../helpers/pages";
import {
  packageModule,
  removeProjectConfig,
  writeProjectConfig,
} from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { heldBy } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const SOURCE = "env-production";
const CREATION = `POST /api/cloud/projects/${PROJECT}/environments`;
const GENERATED = /^[0-9a-f]{64}$/;
const MODULES = {
  dms: packageModule("@antelopejs/dms"),
  shop: packageModule("@acme/shop"),
};
const JWT_PATH = "modules.dms.config.auth.jwtSecret";

const refusalSchema = z.object({ error: z.string(), message: z.string() });

/** What Production's services hold, each a secret set by hand. */
async function productionHolds(
  cloud: MockCloud,
  secrets: Record<string, string>,
): Promise<void> {
  await newGitHubRepository();
  await connectProject(cloud);
  cloud.setEnvironments(PROJECT, [
    {
      id: SOURCE,
      name: "production",
      branch: "env/production",
      services: ["web", "dashboard"],
    },
  ]);
  const variables = Object.entries(secrets).map(([held, value]) => {
    const [service, key] = held.split(" ");
    const serviceId = `svc-${SOURCE}-${service}`;
    return { kind: "manual", serviceId, key, value, secret: true };
  });
  const set = await fetch(`${cloud.origin}/__mock/variables`, {
    method: "POST",
    body: JSON.stringify({ variables, published: [] }),
  });
  assert.ok(set.ok);
}

/** The value a service of the environment `name` holds. */
function valueOf(
  cloud: MockCloud,
  name: string,
  service: string,
  key: string,
): string | undefined {
  const id = cloud
    .environmentsOf(PROJECT)
    .find((environment) => environment.name === name)
    ?.services.find((one) => one.name === service)?.id;
  const held = heldBy(cloud, id ?? "", key);
  return held?.kind === "manual" ? held.value : undefined;
}

/** Copies Production as `name`, as AntelopeJS Cloud does for a creation it was asked for. */
async function copyInCloud(cloud: MockCloud, name: string): Promise<void> {
  const copied = await fetch(
    `${cloud.origin}/api/cloud/projects/${PROJECT}/environments`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${cloud.tokens[0]}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name, branch: `env/${name}`, cloneFrom: SOURCE }),
    },
  );
  assert.ok(copied.ok);
}

function createCopy(): Promise<Response> {
  return postTo("environments", "/create", { name: "qa", cloneFrom: SOURCE });
}

describe("A copy of Production shares none of the project's secrets with it", () => {
  const cloud = withMockCloud();
  afterEach(removeProjectConfig);

  it("is not created while the config needs an environment variable to load", async () => {
    await productionHolds(cloud(), { "web JWT_SECRET": "production-jwt" });
    await writeFile(
      join(process.cwd(), "antelope.config.ts"),
      `const origins = process.env.ORIGINS.split(",");
export default {
  name: "needs-the-environment",
  modules: { dms: { source: { type: "package", package: "@antelopejs/dms", version: "1.0.0" }, config: { origins } } },
  envOverrides: { JWT_SECRET: "${JWT_PATH}" },
};
`,
    );

    const refused = await createCopy();
    const { error, message } = refusalSchema.parse(await refused.json());

    assert.deepEqual(
      [refused.status, error, cloud().requests.includes(CREATION)],
      [409, "environment_copy_config_unreadable", false],
    );
    assert.match(englishText(message) ?? "", /antelope\.config\.ts/);
  });

  it("gets one new value for a variable that carries both shared secrets", async () => {
    await writeProjectConfig(MODULES, {
      SHARED: [
        "modules.dms.config.frontend.bootstrapSecret",
        "modules.dms.config.htmlRender.serviceSecret",
      ],
    });
    await productionHolds(cloud(), {
      "dashboard DMS_BOOTSTRAP_SECRET": "production-shared",
      "dashboard DMS_HTML_RENDER_SECRET": "production-shared",
      "web SHARED": "production-shared",
    });

    const created = await createCopy();
    const shared = valueOf(cloud(), "qa", "web", "SHARED");

    assert.equal(created.status, 200, await created.clone().text());
    assert.match(shared ?? "", GENERATED);
    assert.deepEqual(
      ["DMS_BOOTSTRAP_SECRET", "DMS_HTML_RENDER_SECRET"].map((key) =>
        valueOf(cloud(), "qa", "dashboard", key),
      ),
      [shared, shared],
    );
  });

  it("gets a new value for a secret that another module reads too", async () => {
    await writeProjectConfig(MODULES, {
      JWT_SECRET: [JWT_PATH, "modules.shop.config.sessionSecret"],
    });
    await productionHolds(cloud(), { "web JWT_SECRET": "production-jwt" });

    const created = await createCopy();

    assert.equal(created.status, 200, await created.clone().text());
    assert.match(valueOf(cloud(), "qa", "web", "JWT_SECRET") ?? "", GENERATED);
  });
});

describe("A stage the first-run setup copies from Production", () => {
  const cloud = withMockCloud();

  beforeEach(async () => {
    await writeProjectConfig(MODULES, { JWT_SECRET: JWT_PATH });
    await productionHolds(cloud(), { "web JWT_SECRET": "production-jwt" });
    await postTo("setup", "/plan/existing-project", { projectId: PROJECT });
    await postTo("setup", "/plan/stages", { preview: false, staging: true });
  });
  afterEach(removeProjectConfig);

  function stagingSecret(): string | undefined {
    return valueOf(cloud(), "staging", "web", "JWT_SECRET");
  }

  it("gets secrets of its own on the next apply when the answer of the copy was lost, and keeps them after", async () => {
    cloud().failRequests({
      when: (request) => request === CREATION,
      status: 504,
      code: null,
    });
    const lost = await postTo("setup", "/apply");
    cloud().failRequests(null);
    await copyInCloud(cloud(), "staging");
    const copied = stagingSecret();

    const applied = await postTo("setup", "/apply");
    const renewed = stagingSecret();
    await postTo("setup", "/apply");

    assert.deepEqual(
      [lost.status, copied, applied.status],
      [409, "production-jwt", 200],
      await applied.clone().text(),
    );
    assert.match(renewed ?? "", GENERATED);
    assert.equal(stagingSecret(), renewed);
  });

  it("keeps the secrets it holds when no apply copied it", async () => {
    await copyInCloud(cloud(), "staging");

    const applied = await postTo("setup", "/apply");

    assert.equal(applied.status, 200, await applied.clone().text());
    assert.equal(stagingSecret(), "production-jwt");
  });
});
