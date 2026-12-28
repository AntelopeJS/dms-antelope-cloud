import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { PublishMessage } from "@antelopejs/interface-dms/realtime";
import { dropReadsInFlight } from "../connection/shared-reads";
import { modulePageSlug } from "../pages/slugs";

/** The routes of the Resources page, relative to it. */
export const RESOURCES_ROUTES = {
  state: "/state",
  banner: "/banner",
  environments: "/environments",
  cards: "/cards",
  derived: "/derived",
  limits: "/limits",
  planDialog: "/plan-dialog",
  apply: "/apply",
  publishNote: "/publish-note",
} as const;

/** A route of the Resources page. */
export type ResourcesRoute =
  (typeof RESOURCES_ROUTES)[keyof typeof RESOURCES_ROUTES];

/** The query parameter that names the environment a route answers for. */
export const ENVIRONMENT_PARAMETER = "environment";

/** The realtime topic the Resources page's blocks read their routes again on. */
export const RESOURCES_TOPIC = "antelope-cloud.resources";

/** The URL of the Resources page itself, showing the environment of the name given. */
export function resourcesPageUrl(environment: string): string {
  return `${modulePageSlug("resources")}?${ENVIRONMENT_PARAMETER}=${encodeURIComponent(environment)}`;
}

const PAGE_ENVIRONMENT = `{{query.${ENVIRONMENT_PARAMETER}}}`;

/** The URL of a Resources page route that answers for the project's first environment. */
export function resourcesRoute(route: ResourcesRoute): string {
  return pageRoutePath(modulePageSlug("resources"), route);
}

/** The URL of a Resources page route, for the environment of the name given. */
export function environmentRoute(
  route: ResourcesRoute,
  environment: string,
): string {
  return `${resourcesRoute(route)}?${ENVIRONMENT_PARAMETER}=${encodeURIComponent(environment)}`;
}

/**
 * The URL of a Resources page route, for the environment the page URL names.
 * The dashboard fills the token in from the page's own query and does not
 * read the route while the page names none.
 */
export function pageEnvironmentRoute(route: ResourcesRoute): string {
  return `${resourcesRoute(route)}?${ENVIRONMENT_PARAMETER}=${PAGE_ENVIRONMENT}`;
}

/** Tells the tenant's open Resources pages that what Cloud runs changed. */
export function announceResources(tenantId: string): Promise<void> {
  dropReadsInFlight();
  return PublishMessage(RESOURCES_TOPIC, "changed", { tenantId });
}
