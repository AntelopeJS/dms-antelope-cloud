import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";

/** The name of the dashboard service the module creates. */
export const DASHBOARD_SERVICE = "dashboard";

/** The name of the app service, as AntelopeJS Cloud names the first one of a project and the module names the one it creates. */
export const APP_SERVICE = "app";

const PRODUCTION = "production";
/** AntelopeJS Cloud takes application names of at most this many characters. */
const MAX_APP_NAME_LENGTH = 40;
/** How much of an environment's name an application name keeps. */
const MAX_ENVIRONMENT_PART = 14;

function clipped(slug: string, length: number): string {
  return slug.slice(0, length).replace(/-+$/, "");
}

/**
 * The application name a service of the module is created under, which is
 * where its address starts: the project's name and `-<service>` on
 * Production, with the environment's name in between elsewhere, as
 * AntelopeJS Cloud names the services it copies. The project's name is cut
 * first, then a long environment name, so that the whole fits the length
 * AntelopeJS Cloud takes and two environments of a project keep different
 * names.
 */
export function serviceAppName(
  projectSlug: string,
  environmentName: string,
  service: string,
): string {
  const suffix = `-${service}`;
  const room = MAX_APP_NAME_LENGTH - suffix.length;
  if (environmentName === PRODUCTION) {
    return `${clipped(projectSlug, room)}${suffix}`;
  }
  const environment = clipped(environmentName, MAX_ENVIRONMENT_PART);
  const project = clipped(projectSlug, room - environment.length - 1);
  return `${project}-${environment}${suffix}`;
}

const HTTP_UNAUTHORIZED = 401;

/** A service of an environment, as AntelopeJS Cloud lists it. */
export interface ListedService {
  readonly id: string;
  readonly name: string;
}

/** An environment and the services AntelopeJS Cloud lists for it. */
export interface ListedEnvironment {
  readonly id: string;
  readonly services: readonly ListedService[];
}

/**
 * What the services of an environment are: the databases AntelopeJS Cloud
 * runs for it, the dashboard of the project when it runs one, and the app
 * services, which is every other service.
 */
export interface ServiceRoles {
  /** The databases, by service id. */
  readonly databases: ReadonlySet<string>;
  /** The services that are neither a database nor the dashboard, in order. */
  readonly apps: readonly string[];
  /** The dashboard, `null` when the environment runs none. */
  readonly dashboard: string | null;
}

/**
 * What a service says of the Dockerfile that builds it: its path, `null` for
 * none, or `undefined` when AntelopeJS Cloud does not say, either because it
 * refused the read or because it does not know the setting yet.
 */
type NamedDockerfile = string | null | undefined;

async function dockerfileOf(
  api: CloudApi,
  serviceId: string,
): Promise<NamedDockerfile> {
  try {
    const { source } = await api.serviceSettings(serviceId);
    return source?.dockerfilePath;
  } catch (error) {
    const isUnreadable =
      error instanceof CloudApiError && error.status !== HTTP_UNAUTHORIZED;
    if (!isUnreadable) throw error;
    return undefined;
  }
}

/** A service that is not a database, and what it says of its Dockerfile. */
interface Candidate extends ListedService {
  readonly dockerfile: NamedDockerfile;
}

function looksLikeDashboard({ name, dockerfile }: Candidate): boolean {
  return dockerfile === undefined
    ? name === DASHBOARD_SERVICE
    : dockerfile !== null && dockerfile !== "";
}

/**
 * The one service the Dockerfile `builtBy` builds, or, where AntelopeJS Cloud
 * does not say what builds a service, the one named `dashboard`.
 */
function builtByDockerfile(
  candidates: readonly Candidate[],
  builtBy: string,
): string | null {
  const built = candidates.filter(({ name, dockerfile }) =>
    dockerfile === undefined
      ? name === DASHBOARD_SERVICE
      : dockerfile === builtBy,
  );
  return built.length === 1 ? built[0].id : null;
}

/**
 * The dashboard among the services of an environment that are not databases.
 * One service alone is the app, whatever builds it. Of several, the
 * dashboard is the one a Dockerfile it names builds; when AntelopeJS Cloud
 * does not say what builds a service, the one named `dashboard`. Several
 * such services are told apart by that name, and none is the dashboard when
 * it does not settle it.
 *
 * @param builtBy The Dockerfile that builds the dashboard of a project that
 * has one: the one service it builds is the dashboard, even when it is alone
 */
export function dashboardAmong(
  candidates: readonly Candidate[],
  builtBy: string | null = null,
): string | null {
  const known =
    builtBy === null ? null : builtByDockerfile(candidates, builtBy);
  if (known !== null) return known;
  if (candidates.length < 2) return null;
  const dashboards = candidates.filter(looksLikeDashboard);
  if (dashboards.length === 1) return dashboards[0].id;
  const named = dashboards.filter(({ name }) => name === DASHBOARD_SERVICE);
  return named.length === 1 ? named[0].id : null;
}

/**
 * What each of `services` is, given the databases among them. The Dockerfile
 * of a service is read only when several services are not databases, or when
 * the project has a dashboard to tell from its app: with one service and
 * none, there is nothing to tell apart.
 *
 * @param databases The ids of the databases AntelopeJS Cloud runs for the environment
 * @param dashboardDockerfile The Dockerfile that builds the dashboard of a project that has one
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, or
 * answers with a refused token
 */
export async function rolesAmong(
  api: CloudApi,
  services: readonly ListedService[],
  databases: ReadonlySet<string>,
  dashboardDockerfile: string | null = null,
): Promise<ServiceRoles> {
  const others = services.filter(({ id }) => !databases.has(id));
  const reads = others.length >= (dashboardDockerfile === null ? 2 : 1);
  const candidates = !reads
    ? []
    : await Promise.all(
        others.map(async ({ id, name }) => ({
          id,
          name,
          dockerfile: await dockerfileOf(api, id),
        })),
      );
  const dashboard = dashboardAmong(candidates, dashboardDockerfile);
  return {
    databases,
    apps: others.flatMap(({ id }) => (id === dashboard ? [] : [id])),
    dashboard,
  };
}

/**
 * Reads what each service of an environment is: its databases from
 * AntelopeJS Cloud, then the rest as {@link rolesAmong} tells them apart.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, or
 * answers with a refused token
 */
export async function serviceRolesOf(
  api: CloudApi,
  projectId: string,
  environment: ListedEnvironment,
  dashboardDockerfile: string | null = null,
): Promise<ServiceRoles> {
  const { resources } = await api.environmentResources(
    projectId,
    environment.id,
  );
  return rolesAmong(
    api,
    environment.services,
    new Set(resources.map(({ serviceId }) => serviceId)),
    dashboardDockerfile,
  );
}

/** The one app service of an environment: `null` when it runs none, or several. */
export function appOf({ apps }: ServiceRoles): string | null {
  return apps.length === 1 ? apps[0] : null;
}

/** A project as AntelopeJS Cloud answers it, with the host of each service. */
export type ProjectHosts = Awaited<ReturnType<CloudApi["readProject"]>>;

/**
 * The address a service of an environment answers on, `null` when the
 * internet does not reach it.
 */
export function serviceAddress(
  project: ProjectHosts,
  environmentId: string,
  serviceId: string,
): string | null {
  const host = project.environments
    .find(({ id }) => id === environmentId)
    ?.services.find(({ id }) => id === serviceId)?.primaryHost;
  return host ? `https://${host}` : null;
}
