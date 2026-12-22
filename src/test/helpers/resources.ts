import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import type { CatalogEntry } from "../mock-cloud-resources";
import { callApi, ownerToken } from "./api";

const PAGE_SLUG = "/modules/antelope-cloud/resources";

/** The path of a route of the Resources page, for an environment when one is named. */
export function resourcesPath(route: string, environment?: string): string {
  const path = pageRoutePath(PAGE_SLUG, route);
  return environment === undefined
    ? path
    : `${path}?environment=${encodeURIComponent(environment)}`;
}

/**
 * Reads a route of the Resources page as the owner and parses its answer,
 * `null` when it sends none.
 */
export async function readResourcesRoute<T>(
  route: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  environment?: string,
): Promise<T> {
  const response = await callApi(
    resourcesPath(route, environment),
    await ownerToken(),
  );
  if (!response.ok) {
    throw new Error(`GET ${route} answered ${response.status}`);
  }
  const body = await response.text();
  return schema.parse(body === "" ? null : JSON.parse(body));
}

/** Posts to a route of the Resources page as the owner. */
export async function postResourcesRoute(
  route: string,
  environment?: string,
): Promise<Response> {
  return callApi(resourcesPath(route, environment), await ownerToken(), {});
}

const guardSchema = z.object({
  ready: z.boolean(),
  emptyState: z
    .object({
      title: z.string(),
      description: z.string(),
      actions: z.array(z.object({ label: z.string(), to: z.string() })),
    })
    .optional(),
});

/** What the Resources page's connection `Guard` reads. */
export function readGuard(
  environment?: string,
): Promise<z.infer<typeof guardSchema>> {
  return readResourcesRoute("/state", guardSchema, environment);
}

const cardsSchema = z.object({
  items: z.array(
    z.object({
      title: z.string(),
      state: z.string(),
      stateTone: z.string(),
      iconTone: z.string(),
      description: z.string(),
      readout: z.array(z.string()),
      to: z.string(),
    }),
  ),
});

/** A card of the Resources page, with the fields the tests check. */
export type CardAnswer = z.infer<typeof cardsSchema>["items"][number];

/** The resource cards of an environment: what runs, what the plan creates, what Cloud cannot provide. */
export async function readCards(environment?: string): Promise<CardAnswer[]> {
  return (await readResourcesRoute("/cards", cardsSchema, environment)).items;
}

const environmentsSchema = z.object({
  items: z.array(z.object({ title: z.string(), to: z.string() })),
});

/** The environment cards of the page, each a link to the page for it. */
export async function readEnvironments(
  environment?: string,
): Promise<z.infer<typeof environmentsSchema>["items"]> {
  return (
    await readResourcesRoute("/environments", environmentsSchema, environment)
  ).items;
}

const rowsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
      detail: z.string().optional(),
    }),
  ),
});

/** A row of a `KeyValueList` route of the Resources page. */
export type RowAnswer = z.infer<typeof rowsSchema>["items"][number];

/** The rows of the `derived` or `limits` route of the page. */
export async function readRows(
  route: "/derived" | "/limits",
  environment?: string,
): Promise<RowAnswer[]> {
  return (await readResourcesRoute(route, rowsSchema, environment)).items;
}

const bannerSchema = z
  .object({
    title: z.string(),
    description: z.string(),
    tone: z.string().optional(),
    size: z.string().optional(),
    actions: z
      .array(
        z.object({
          label: z.string(),
          to: z.string().optional(),
          target: z.object({ url: z.string() }).optional(),
          confirm: z.object({ from: z.string() }).optional(),
        }),
      )
      .optional(),
  })
  .nullable();

/** A fetched banner of the page, `null` for none. */
export type BannerAnswer = z.infer<typeof bannerSchema>;

/** Reads the top banner of the page, or the publish note, for an environment. */
export function readBannerRoute(
  route: "/banner" | "/publish-note",
  environment?: string,
): Promise<BannerAnswer> {
  return readResourcesRoute(route, bannerSchema, environment);
}

const dialogSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  confirmLabel: z.string().optional(),
  blocked: z.boolean().optional(),
  impact: z
    .array(
      z.object({
        icon: z.string(),
        label: z.string(),
        count: z.string().optional(),
      }),
    )
    .optional(),
});

/** The dialog "Review plan" opens, as the tests read it. */
export type DialogAnswer = z.infer<typeof dialogSchema>;

/** Reads the plan dialog of an environment. */
export function readPlanDialog(environment?: string): Promise<DialogAnswer> {
  return readResourcesRoute("/plan-dialog", dialogSchema, environment);
}

/** The MongoDB the mock's `production` environment runs once a test says so. */
export const RUNNING_MONGODB: EnvironmentResource = {
  serviceId: "svc-env-production-mongodb",
  name: "mongodb",
  appName: "mongodb-env-production",
  engine: "mongodb",
  mode: "single",
  module: "@antelopejs/mongodb",
  label: "MongoDB",
  version: "8.0",
  volumeGb: 10,
  instances: 1,
  backups: true,
  connectionVariable: "MONGODB_URL",
  monthlyCost: { included: false, currency: "EUR", floor: 6.4, ceiling: 9.6 },
};

/**
 * The Redis the mock's `production` environment runs once a test says so, as
 * an API that sends no `productName` answers: these tests cover the fallback.
 */
export const RUNNING_REDIS: EnvironmentResource = {
  serviceId: "svc-env-production-redis",
  name: "redis",
  appName: "redis-env-production",
  engine: "redis",
  mode: "single",
  module: "@antelopejs/redis",
  label: "Redis",
  version: "7",
  volumeGb: 1,
  instances: 1,
  backups: false,
  connectionVariable: "REDIS_URL",
  monthlyCost: { included: false, currency: "EUR", floor: 1.2, ceiling: 2.4 },
};

/**
 * A catalog of one module, Redis, that the Free plan runs: with it a Free
 * environment can have something to create. It plans a Redis with no
 * `productName`, as an API older than the Valkey-only one does.
 */
export const FREE_REDIS_CATALOG: CatalogEntry[] = [
  {
    module: "@antelopejs/redis",
    engine: "redis",
    mode: "single",
    label: "Redis",
    version: "7",
    volumeGb: 1,
    instances: 1,
    backups: false,
    connectionVariable: "REDIS_URL",
    monthlyCost: null,
    offered: true,
    requiredTier: "free",
  },
];
