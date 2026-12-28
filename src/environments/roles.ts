import { createHash } from "node:crypto";
import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";
import { DASHBOARD_DOCKERFILE } from "../dashboard/dockerfile";

/** The name of the dashboard service the module creates. */
export const DASHBOARD_SERVICE = "dashboard";

/** The name of the app service, as AntelopeJS Cloud names the first one of a project and the module names the one it creates. */
export const APP_SERVICE = "app";

const PRODUCTION = "production";
/** AntelopeJS Cloud takes application names of at most this many characters. */
const MAX_APP_NAME_LENGTH = 40;
/** How much of an environment's name an application name keeps. */
const MAX_ENVIRONMENT_PART = 14;
/** How much of its digest ends an environment's name that was cut. */
const DIGEST_LENGTH = 4;

function clipped(slug: string, length: number): string {
  return slug.slice(0, length).replace(/-+$/, "");
}

/**
 * An environment's name as an application name keeps it. One that is cut ends
 * with a digest of the whole, so two that start alike stay apart.
 */
function environmentPart(name: string): string {
  if (name.length <= MAX_ENVIRONMENT_PART) return name;
  const digest = createHash("sha256")
    .update(name)
    .digest("hex")
    .slice(0, DIGEST_LENGTH);
  const kept = clipped(name, MAX_ENVIRONMENT_PART - DIGEST_LENGTH - 1);
  return `${kept}-${digest}`;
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
  const environment = environmentPart(environmentName);
  const project = clipped(projectSlug, room - environment.length - 1);
  return `${project}-${environment}${suffix}`;
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVER_ERROR = 500;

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
  /**
   * Where the one app mounts its volume: `null` for no app or several, for an
   * app without a volume, and for one whose settings AntelopeJS Cloud refuses
   * to read.
   */
  readonly appVolume: string | null;
}

/**
 * What a service says of the Dockerfile that builds it: its path, `null` for
 * none, or `undefined` when AntelopeJS Cloud does not say, either because it
 * refused the read or because it does not know the setting yet.
 */
type NamedDockerfile = string | null | undefined;

/** What the roles take from the settings of a service. */
interface SettingsRead {
  readonly dockerfile: NamedDockerfile;
  /** Where it mounts its volume, `null` for none or when AntelopeJS Cloud does not say. */
  readonly volume: string | null;
}

async function settingsOf(
  api: CloudApi,
  serviceId: string,
): Promise<SettingsRead> {
  try {
    const { source, volumes } = await api.serviceSettings(serviceId);
    return {
      dockerfile: source?.dockerfilePath,
      volume: volumes?.[0]?.mountPath ?? null,
    };
  } catch (error) {
    const isUnreadable =
      error instanceof CloudApiError &&
      error.status !== HTTP_UNAUTHORIZED &&
      error.status < HTTP_SERVER_ERROR;
    if (!isUnreadable) throw error;
    return { dockerfile: undefined, volume: null };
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
 * The one service that {@link DASHBOARD_DOCKERFILE} builds, or, where
 * AntelopeJS Cloud does not say what builds a service, the one named
 * `dashboard`.
 */
function builtByDashboardDockerfile(
  candidates: readonly Candidate[],
): string | null {
  const built = candidates.filter(({ name, dockerfile }) =>
    dockerfile === undefined
      ? name === DASHBOARD_SERVICE
      : dockerfile === DASHBOARD_DOCKERFILE,
  );
  return built.length === 1 ? built[0].id : null;
}

/**
 * The dashboard among the services of an environment that are not databases.
 * The one service {@link DASHBOARD_DOCKERFILE} builds is the dashboard, even
 * when it is alone: the environment then runs no app. Otherwise one service
 * alone is the app, whatever builds it. Of several, the dashboard is the one
 * a Dockerfile it names builds; when AntelopeJS Cloud does not say what builds
 * a service, the one named `dashboard`. Several such services are told apart
 * by that name, and none is the dashboard when it does not settle it.
 */
export function dashboardAmong(
  candidates: readonly Candidate[],
): string | null {
  const known = builtByDashboardDockerfile(candidates);
  if (known !== null) return known;
  if (candidates.length < 2) return null;
  const dashboards = candidates.filter(looksLikeDashboard);
  if (dashboards.length === 1) return dashboards[0].id;
  const named = dashboards.filter(({ name }) => name === DASHBOARD_SERVICE);
  return named.length === 1 ? named[0].id : null;
}

/** The read of the databases an environment runs. */
type RunningDatabases = Promise<{
  readonly resources: readonly { readonly serviceId: string }[];
}>;

/** A service, and the read of its settings that has started. */
interface SettingsReading extends ListedService {
  readonly settings: Promise<SettingsRead>;
}

async function tellApart(
  readings: readonly SettingsReading[],
  running: RunningDatabases,
): Promise<ServiceRoles> {
  const { resources } = await running;
  const databases = new Set(resources.map(({ serviceId }) => serviceId));
  const candidates = await Promise.all(
    readings
      .filter(({ id }) => !databases.has(id))
      .map(async ({ id, name, settings }) => ({
        id,
        name,
        ...(await settings),
      })),
  );
  const dashboard = dashboardAmong(candidates);
  const apps = candidates.filter(({ id }) => id !== dashboard);
  return {
    databases,
    apps: apps.map(({ id }) => id),
    dashboard,
    appVolume: apps.length === 1 ? apps[0].volume : null,
  };
}

/**
 * What each of `services` is, given the read of the databases among them. The
 * settings of every service are read once, beside `running`, for its
 * Dockerfile, since the one that builds the dashboard is not the app even
 * when it is alone, and for its volume. Those of a database are left aside,
 * whatever they answer and however long they take. A caller may await other
 * reads first: a failure here waits until the roles are awaited.
 *
 * @param running The read of the resources AntelopeJS Cloud runs for the environment
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, or
 * answers with a refused token, the one of `running` first
 */
export function rolesAmong(
  api: CloudApi,
  services: readonly ListedService[],
  running: RunningDatabases,
): Promise<ServiceRoles> {
  const readings = services.map(({ id, name }) => ({
    id,
    name,
    settings: settingsOf(api, id),
  }));
  const roles = tellApart(readings, running);
  for (const read of [...readings.map(({ settings }) => settings), roles]) {
    read.catch(() => undefined);
  }
  return roles;
}

/**
 * Reads what each service of an environment is: its databases from
 * AntelopeJS Cloud, beside the settings {@link rolesAmong} tells the rest
 * apart with.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, or
 * answers with a refused token
 */
export function serviceRolesOf(
  api: CloudApi,
  projectId: string,
  environment: ListedEnvironment,
): Promise<ServiceRoles> {
  return rolesAmong(
    api,
    environment.services,
    api.environmentResources(projectId, environment.id),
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
