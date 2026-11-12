import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";

/** The name of the dashboard service the module creates. */
export const DASHBOARD_SERVICE = "dashboard";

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
 * The dashboard among the services of an environment that are not databases.
 * One service alone is the app, whatever builds it. Of several, the
 * dashboard is the one a Dockerfile it names builds; when AntelopeJS Cloud
 * does not say what builds a service, the one named `dashboard`. Several
 * such services are told apart by that name, and none is the dashboard when
 * it does not settle it.
 */
export function dashboardAmong(
  candidates: readonly Candidate[],
): string | null {
  if (candidates.length < 2) return null;
  const dashboards = candidates.filter(looksLikeDashboard);
  if (dashboards.length === 1) return dashboards[0].id;
  const named = dashboards.filter(({ name }) => name === DASHBOARD_SERVICE);
  return named.length === 1 ? named[0].id : null;
}

/**
 * What each of `services` is, given the databases among them. The Dockerfile
 * of a service is read only when several services are not databases: with
 * one, there is nothing to tell apart.
 *
 * @param databases The ids of the databases AntelopeJS Cloud runs for the environment
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, or
 * answers with a refused token
 */
export async function rolesAmong(
  api: CloudApi,
  services: readonly ListedService[],
  databases: ReadonlySet<string>,
): Promise<ServiceRoles> {
  const others = services.filter(({ id }) => !databases.has(id));
  const candidates =
    others.length < 2
      ? []
      : await Promise.all(
          others.map(async ({ id, name }) => ({
            id,
            name,
            dockerfile: await dockerfileOf(api, id),
          })),
        );
  const dashboard = dashboardAmong(candidates);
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
): Promise<ServiceRoles> {
  const { resources } = await api.environmentResources(
    projectId,
    environment.id,
  );
  return rolesAmong(
    api,
    environment.services,
    new Set(resources.map(({ serviceId }) => serviceId)),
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
