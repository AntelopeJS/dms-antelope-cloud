import type {
  AppTier,
  DatabaseEngine,
  DatabaseMode,
  EnvironmentResource,
  MonthlyCost,
  PlannedResource,
  ResourcePlan,
  ResourcePlanRefusal,
  UnprovidedResource,
} from "@antelopejs/cloud-sdk";
import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";

const TIERS = ["free", "hobby", "pro"] as const satisfies readonly AppTier[];
const ENGINES = [
  "mongodb",
  "postgres",
  "mysql",
  "redis",
  "valkey",
] as const satisfies readonly DatabaseEngine[];
const MODES = ["single", "ha"] as const satisfies readonly DatabaseMode[];

const monthlyCostSchema = z.union([
  z.object({ included: z.literal(true), currency: z.string() }),
  z.object({
    included: z.literal(false),
    currency: z.string(),
    floor: z.number(),
    ceiling: z.number(),
  }),
]);

const figuresSchema = {
  label: z.string(),
  productName: z.string().optional(),
  version: z.string(),
  volumeGb: z.number(),
  instances: z.number().int(),
  backups: z.boolean(),
  connectionVariable: z.string(),
  monthlyCost: monthlyCostSchema.nullable(),
};

const environmentResourceSchema = z.object({
  ...figuresSchema,
  serviceId: z.string(),
  name: z.string(),
  appName: z.string(),
  engine: z.enum(ENGINES),
  mode: z.enum(MODES),
  module: z.string().nullable(),
});

const catalogEntrySchema = z.object({
  module: z.string(),
  engine: z.enum(ENGINES),
  mode: z.enum(MODES),
  ...figuresSchema,
  /** The service name Cloud creates it under, when that is not the engine's. */
  serviceName: z.string().optional(),
  offered: z.boolean(),
  requiredTier: z.enum(TIERS),
});

/**
 * What the mock's catalog knows about a module: the database it needs
 * (`engine`, and the figures of the one it would create), whether Cloud
 * `offered` it, and the cheapest tier that runs it.
 */
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;

/** The bodies the resource control routes take. */
export const resourceControlSchemas = {
  resources: z.object({
    environmentId: z.string(),
    resources: z.array(environmentResourceSchema),
  }),
  tier: z.object({ tier: z.enum(TIERS) }),
  catalog: z.object({ entries: z.array(catalogEntrySchema) }),
  busy: z.object({ busy: z.boolean() }),
};

/** Everything the mock remembers about the databases of the environments. */
export interface ResourcesState {
  /** The databases each environment runs, by environment id. */
  resources: Map<string, EnvironmentResource[]>;
  /** The tier of the workspace's plan. */
  tier: AppTier;
  /** The modules that need a database, and what Cloud makes of each. */
  catalog: CatalogEntry[];
  /** Whether another apply holds the environment's lock. */
  busy: boolean;
  /**
   * The databases an environment copy brought, by service id: AntelopeJS
   * Cloud never delivers one, as a copy deploys nothing and no deployment of
   * the app ships a database.
   */
  undelivered: Set<string>;
}

/** An environment as the resource routes read it. */
export interface ResourceTarget {
  id: string;
  name: string;
  /** The services it runs besides its databases. */
  services: number;
  /** Adds the databases an apply created to the environment, as services no deployment ships. */
  attach(created: readonly EnvironmentResource[]): void;
}

/** A route of the mock's resources API, for one environment of one project. */
export interface ResourceRoute {
  method: string;
  path: RegExp;
  answer(state: ResourcesState, target: ResourceTarget, body: string): Reply;
}

const EUR = "EUR";

/** The modules the mock knows, as Cloud's catalog would list them. */
export const DEFAULT_CATALOG: CatalogEntry[] = [
  {
    module: "@antelopejs/mongodb",
    engine: "mongodb",
    mode: "single",
    label: "MongoDB",
    version: "8.0",
    volumeGb: 10,
    instances: 1,
    backups: true,
    connectionVariable: "MONGODB_URL",
    monthlyCost: { included: false, currency: EUR, floor: 6.4, ceiling: 9.6 },
    offered: true,
    requiredTier: "free",
  },
  {
    module: "@antelopejs/redis",
    engine: "valkey",
    mode: "single",
    label: "Valkey",
    productName: "Antelope Key-Value Store",
    serviceName: "key-value",
    version: "9.1",
    volumeGb: 1,
    instances: 1,
    backups: false,
    connectionVariable: "REDIS_URL",
    monthlyCost: { included: false, currency: EUR, floor: 1.2, ceiling: 2.4 },
    offered: true,
    requiredTier: "hobby",
  },
  {
    module: "@antelopejs/mysql",
    engine: "mysql",
    mode: "single",
    label: "MySQL",
    version: "8.4",
    volumeGb: 10,
    instances: 1,
    backups: true,
    connectionVariable: "MYSQL_URL",
    monthlyCost: { included: true, currency: EUR },
    offered: true,
    requiredTier: "pro",
  },
  {
    module: "@antelopejs/postgres",
    engine: "postgres",
    mode: "single",
    label: "PostgreSQL",
    version: "16",
    volumeGb: 10,
    instances: 1,
    backups: false,
    connectionVariable: "POSTGRES_URL",
    monthlyCost: null,
    offered: false,
    requiredTier: "pro",
  },
];

/** The ceilings of a tier: its services per environment, and its databases where it caps them. */
interface TierLimits {
  planName: string;
  services: number;
  databases: number | null;
}

const TIER_LIMITS: Record<AppTier, TierLimits> = {
  free: { planName: "Free", services: 2, databases: 1 },
  hobby: { planName: "Hobby", services: 10, databases: null },
  pro: { planName: "Pro", services: 50, databases: null },
};

const PREVIEW_ENVIRONMENT = "preview";

/** The mock's refusals, each with the error key its apply answers with. */
export const REFUSAL_ERROR_KEYS: Record<ResourcePlanRefusal, string> = {
  preview_environment: "cloud.errors.resources.preview_environment",
  services_per_environment: "cloud.errors.resources.over_service_limit",
  databases_per_environment: "cloud.errors.resources.over_database_limit",
};

/** The resources of a mock that nobody configured: none, on a Pro plan. */
export function createResourcesState(): ResourcesState {
  return {
    resources: new Map(),
    tier: "pro",
    catalog: DEFAULT_CATALOG,
    busy: false,
    undelivered: new Set(),
  };
}

function tierRank(tier: AppTier): number {
  return TIERS.indexOf(tier);
}

function sumCosts(costs: (MonthlyCost | null)[]): MonthlyCost | null {
  if (costs.length === 0) return { included: true, currency: EUR };
  let floor = 0;
  let ceiling = 0;
  for (const cost of costs) {
    if (cost === null) return null;
    if (!cost.included) {
      floor += cost.floor;
      ceiling += cost.ceiling;
    }
  }
  return floor === 0 && ceiling === 0
    ? { included: true, currency: EUR }
    : { included: false, currency: EUR, floor, ceiling };
}

function planned(
  entry: CatalogEntry,
  taken: ReadonlySet<string>,
): PlannedResource & Pick<CatalogEntry, "productName"> {
  const base = entry.serviceName ?? entry.engine;
  let name = base;
  for (let suffix = 2; taken.has(name); suffix += 1) {
    name = `${base}-${suffix}`;
  }
  return {
    module: entry.module,
    engine: entry.engine,
    mode: entry.mode,
    label: entry.label,
    productName: entry.productName,
    version: entry.version,
    volumeGb: entry.volumeGb,
    instances: entry.instances,
    backups: entry.backups,
    connectionVariable: entry.connectionVariable,
    monthlyCost: entry.monthlyCost,
    name,
  };
}

function unprovided(
  entry: CatalogEntry,
  tier: AppTier,
): UnprovidedResource | undefined {
  const { module, label } = entry;
  if (!entry.offered) return { module, resource: label, reason: "not_offered" };
  if (tierRank(tier) < tierRank(entry.requiredTier)) {
    return {
      module,
      resource: label,
      reason: "not_on_plan",
      requiredTier: entry.requiredTier,
    };
  }
  return undefined;
}

function refusalsOf(
  state: ResourcesState,
  target: ResourceTarget,
  created: number,
): ResourcePlanRefusal[] {
  if (created === 0) return [];
  const limits = TIER_LIMITS[state.tier];
  const held = state.resources.get(target.id)?.length ?? 0;
  const refusals: ResourcePlanRefusal[] = [];
  if (state.tier === "free" && target.name === PREVIEW_ENVIRONMENT) {
    refusals.push("preview_environment");
  }
  if (target.services + held + created > limits.services) {
    refusals.push("services_per_environment");
  }
  if (limits.databases !== null && held + created > limits.databases) {
    refusals.push("databases_per_environment");
  }
  return refusals;
}

function planOf(
  state: ResourcesState,
  target: ResourceTarget,
  modules: readonly string[],
): ResourcePlan {
  const running = state.resources.get(target.id) ?? [];
  const taken = new Set(running.map(({ name }) => name));
  const create: PlannedResource[] = [];
  const existing: ResourcePlan["existing"] = [];
  const missing: UnprovidedResource[] = [];
  for (const entry of state.catalog) {
    if (!modules.includes(entry.module)) continue;
    const refused = unprovided(entry, state.tier);
    const served = running.find(({ module }) => module === entry.module);
    if (refused) missing.push(refused);
    else if (served) {
      const { serviceId, name, engine } = served;
      existing.push({ module: entry.module, serviceId, name, engine });
    } else {
      const next = planned(entry, taken);
      taken.add(next.name);
      create.push(next);
    }
  }
  const limits = TIER_LIMITS[state.tier];
  const used = target.services + running.length;
  const refusals = refusalsOf(state, target, create.length);
  return {
    create,
    existing,
    unprovided: missing,
    cost: sumCosts(create.map(({ monthlyCost }) => monthlyCost)),
    limits: {
      tier: state.tier,
      planName: limits.planName,
      servicesPerEnvironment: {
        used,
        ceiling: limits.services,
        afterApply: used + create.length,
      },
      databasesPerEnvironment:
        limits.databases === null
          ? null
          : {
              used: running.length,
              ceiling: limits.databases,
              afterApply: running.length + create.length,
            },
    },
    refusals,
    canApply: refusals.length === 0,
  };
}

const modulesSchema = z.object({ modules: z.array(z.string()) });

function modulesOf(body: string): readonly string[] {
  return modulesSchema.parse(JSON.parse(body)).modules;
}

function apply(
  state: ResourcesState,
  target: ResourceTarget,
  body: string,
): Reply {
  if (state.busy) {
    return {
      status: 503,
      headers: { "retry-after": "2" },
      body: { error: "cloud.errors.resources.apply_in_progress" },
    };
  }
  const modules = modulesOf(body);
  const plan = planOf(state, target, modules);
  const [refusal] = plan.refusals;
  if (refusal) {
    return { status: 409, body: { error: REFUSAL_ERROR_KEYS[refusal] } };
  }
  const created: EnvironmentResource[] = plan.create.map((resource) => ({
    ...resource,
    serviceId: `svc-${target.id}-${resource.name}`,
    appName: `${resource.name}-${target.id}`,
  }));
  state.resources.set(target.id, [
    ...(state.resources.get(target.id) ?? []),
    ...created,
  ]);
  target.attach(created);
  return {
    status: 200,
    body: { created, plan: planOf(state, target, modules) },
  };
}

/**
 * The routes of the resources API below one environment:
 * `GET .../resources`, `POST .../resource-plan` and
 * `POST .../resource-plan/apply`.
 */
export const RESOURCE_ROUTES: ResourceRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments\/([^/]+)\/resources$/,
    answer: (state, target) => ({
      status: 200,
      body: {
        environmentId: target.id,
        resources: state.resources.get(target.id) ?? [],
      },
    }),
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments\/([^/]+)\/resource-plan$/,
    answer: (state, target, body) => ({
      status: 200,
      body: planOf(state, target, modulesOf(body)),
    }),
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments\/([^/]+)\/resource-plan\/apply$/,
    answer: apply,
  },
];

const NO_CONTENT: Reply = { status: 204 };

/** The routes below `/__mock/` that set what the mock holds about databases: all are `POST`. */
export const RESOURCE_CONTROL_ROUTES: [
  string,
  (state: MockState, body: string) => Reply,
][] = [
  [
    "POST /__mock/resources",
    (state, body) => {
      const { environmentId, resources } =
        resourceControlSchemas.resources.parse(JSON.parse(body));
      state.resources.resources.set(environmentId, resources);
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/tier",
    (state, body) => {
      state.resources.tier = resourceControlSchemas.tier.parse(
        JSON.parse(body),
      ).tier;
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/catalog",
    (state, body) => {
      state.resources.catalog = resourceControlSchemas.catalog.parse(
        JSON.parse(body),
      ).entries;
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/apply-busy",
    (state, body) => {
      state.resources.busy = resourceControlSchemas.busy.parse(
        JSON.parse(body),
      ).busy;
      return NO_CONTENT;
    },
  ],
];

/** What a test sets and reads of the mock's databases. */
export interface MockResources {
  /** Sets the databases an environment runs, by environment id. */
  setEnvironmentResources(
    environmentId: string,
    resources: EnvironmentResource[],
  ): void;
  /** Sets the tier of the workspace's plan: `free` refuses what the Free plan refuses. */
  setTier(tier: ResourcesState["tier"]): void;
  /** Replaces the catalog of modules that need a database. */
  setCatalog(entries: ResourcesState["catalog"]): void;
  /** Makes the apply answer 503, as when another apply holds the lock. */
  setApplyBusy(busy: boolean): void;
  /**
   * The service ids of the databases an environment copy brought, which
   * AntelopeJS Cloud never delivers.
   */
  undeliveredDatabases(): string[];
}

/** The controls of the mock's databases, which read `state` anew on each call: a reset replaces them. */
export function resourceControls(state: MockState): MockResources {
  return {
    setEnvironmentResources(environmentId, resources) {
      state.resources.resources.set(environmentId, resources);
    },
    setTier(tier) {
      state.resources.tier = tier;
    },
    setCatalog(entries) {
      state.resources.catalog = entries;
    },
    setApplyBusy(busy) {
      state.resources.busy = busy;
    },
    undeliveredDatabases() {
      return [...state.resources.undelivered];
    },
  };
}
