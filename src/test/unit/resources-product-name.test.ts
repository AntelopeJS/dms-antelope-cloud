import assert from "node:assert/strict";
import type {
  EnvironmentResource,
  PlannedResource,
} from "@antelopejs/cloud-sdk";
import { cardItem, derivedItems, resourceCards } from "../../resources/cards";
import { publishNote, resourcesBanner } from "../../resources/content";
import { planDialog } from "../../resources/plan";
import type { ResourcesRead } from "../../resources/read";

const REDIS_MODULE = "@antelopejs/redis";

const PRODUCT_NAME = "Antelope Key-Value Store";

const SHARED = {
  mode: "single",
  module: REDIS_MODULE,
  volumeGb: 5,
  instances: 1,
  backups: false,
  connectionVariable: "REDIS_URL",
  monthlyCost: null,
} as const;

/**
 * A new key-value database, as AntelopeJS Cloud plans one since it creates
 * Valkey alone. `productName` is newer than the SDK's types.
 */
const PLANNED_VALKEY = {
  ...SHARED,
  productName: PRODUCT_NAME,
  engine: "valkey",
  label: "Valkey",
  version: "9.1",
  name: "key-value",
} as const;
const PLANNED: PlannedResource = PLANNED_VALKEY;

/** A Redis created before: it keeps its engine, and is sold under the same name. */
const RUNNING_REDIS = {
  ...SHARED,
  productName: PRODUCT_NAME,
  engine: "redis",
  label: "Redis",
  version: "8.10",
  serviceId: "db",
  name: "redis",
  appName: "shop-redis",
} as const;
const RUNNING: EnvironmentResource = RUNNING_REDIS;

/** An environment that runs one older Redis, or whose plan creates a Valkey. */
function read(
  state: "running" | "planned",
  canApply = true,
): Extract<ResourcesRead, { kind: "ok" }> {
  const environment = { id: "env-production", name: "production" };
  const running = state === "running";
  const missing = [
    { serviceId: "api", variable: "REDIS_URL", database: RUNNING },
  ];
  return {
    kind: "ok",
    environments: [environment],
    environment,
    modules: { packages: [REDIS_MODULE], inApp: [] },
    resources: running ? [RUNNING] : [],
    plan: {
      create: running ? [] : [PLANNED],
      existing: [],
      unprovided: [],
      cost: null,
      limits: {
        tier: "pro",
        planName: "Pro",
        servicesPerEnvironment: { used: 1, ceiling: 50, afterApply: 2 },
        databasesPerEnvironment: null,
      },
      refusals: [],
      canApply,
    },
    connections: { missing: running ? missing : [], unfed: [] },
  };
}

function textsOf(resources: Extract<ResourcesRead, { kind: "ok" }>): string {
  return JSON.stringify([
    resourceCards(resources.resources, resources.plan).map(cardItem),
    derivedItems(resources.modules, resources),
    resourcesBanner(resources),
    publishNote(resources),
    planDialog(resources),
  ]);
}

describe("A database sold under a name that is not its engine's", () => {
  it("is called by that name wherever the module names it, never by its engine", () => {
    for (const resources of [
      read("running"),
      read("planned"),
      read("planned", false),
    ]) {
      const texts = textsOf(resources);
      assert.match(texts, /Antelope Key-Value Store/);
      assert.doesNotMatch(texts, /\bRedis\b|\bValkey\b/);
    }
  });

  it("is called by that name when nothing carries its address into the app", () => {
    const running = read("running");
    const banner = resourcesBanner({
      ...running,
      connections: {
        missing: [],
        unfed: [
          {
            database: RUNNING,
            path: "modules.redis.config.url",
            suggestion: "REDIS_URL",
          },
        ],
      },
    });
    assert.equal(
      banner?.title,
      "Nothing carries the address of Antelope Key-Value Store into the app",
    );
  });

  it("does not wear its engine's version as its own", () => {
    assert.equal(
      planDialog(read("planned")).impact?.[0].label,
      "Antelope Key-Value Store for @antelopejs/redis",
    );
    const [card] = resourceCards([RUNNING], read("running").plan);
    assert.equal(
      cardItem(card, 0).description,
      "single node · 1 instance · 5 GB volume",
    );
  });

  it("is called by its engine's label and version when the API sends no product name", () => {
    const planned = read("planned");
    const older: PlannedResource = {
      ...SHARED,
      engine: "redis",
      label: "Redis",
      version: "7",
      name: "redis",
    };
    const dialog = planDialog({
      ...planned,
      plan: { ...planned.plan, create: [older] },
    });
    assert.equal(dialog.impact?.[0].label, "Redis 7 for @antelopejs/redis");
  });
});
