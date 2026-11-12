import type { CloudApi, EnvironmentDetail } from "@antelopejs/cloud-sdk";
import {
  badRequest,
  type CloudRefusals,
  conflict,
  unprocessable,
} from "../connection/refusals";
import {
  DASHBOARD_SERVICE,
  serviceAddress,
  serviceRolesOf,
} from "../environments/roles";
import { DASHBOARD_DOCKERFILE } from "./dockerfile";

const PRODUCTION = "production";
/** AntelopeJS Cloud takes application names of at most this many characters. */
const MAX_APP_NAME_LENGTH = 40;
const APP_NAME_SUFFIX = `-${DASHBOARD_SERVICE}`;
/** How much of an environment's name an application name keeps. */
const MAX_ENVIRONMENT_PART = 14;

/**
 * What giving an environment its dashboard did: the service was created,
 * built by `frontend.Dockerfile` and open to the internet (`created`); it
 * existed without an address and got one (`opened`); or it existed with its
 * address and is left as it is (`existing`).
 */
export type DashboardOutcome = "created" | "opened" | "existing";

/** How a page refuses a failed creation or opening of a dashboard. */
export const DASHBOARD_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_environment"),
  codes: new Map([
    [
      "cloud.errors.services.app_name_taken",
      conflict("dashboard_address_taken"),
    ],
    [
      "cloud.errors.settings.subdomain_taken",
      conflict("dashboard_address_taken"),
    ],
    [
      "cloud.errors.settings.service_name_taken",
      conflict("dashboard_name_taken"),
    ],
    [
      "cloud.errors.limits.services_per_environment",
      conflict("dashboard_service_limit"),
    ],
    [
      "cloud.errors.projects.repository_not_granted",
      unprocessable("dashboard_repository_not_visible"),
    ],
    [
      "cloud.errors.settings.invalid_port",
      badRequest("dashboard_port_refused"),
    ],
    [
      "cloud.errors.settings.public_needs_port",
      conflict("dashboard_needs_port"),
    ],
    ["cloud.errors.settings.preview_read_only", conflict("preview_read_only")],
  ]),
};

/** What a dashboard is created from. */
export interface DashboardSource {
  readonly projectId: string;
  /** The repository AntelopeJS Cloud builds it from, as `owner/name`. */
  readonly repository: string;
  /** The port its container answers on. */
  readonly port: number;
}

function clipped(slug: string, length: number): string {
  return slug.slice(0, length).replace(/-+$/, "");
}

/**
 * The application name a dashboard is created under, which is where its
 * address starts: the project's name and `-dashboard` on Production, with
 * the environment's name in between elsewhere, as AntelopeJS Cloud names the
 * services it copies. The project's name is cut first, then a long
 * environment name, so that the whole fits the length AntelopeJS Cloud takes
 * and two environments of a project keep different names.
 */
export function dashboardAppName(
  projectSlug: string,
  environmentName: string,
): string {
  const room = MAX_APP_NAME_LENGTH - APP_NAME_SUFFIX.length;
  if (environmentName === PRODUCTION) {
    return `${clipped(projectSlug, room)}${APP_NAME_SUFFIX}`;
  }
  const environment = clipped(environmentName, MAX_ENVIRONMENT_PART);
  const project = clipped(projectSlug, room - environment.length - 1);
  return `${project}-${environment}${APP_NAME_SUFFIX}`;
}

/**
 * Gives an environment its dashboard: a second service that builds the
 * project's repository with `frontend.Dockerfile`, answers on `port` and is
 * open to the internet on its own address. An environment that runs a
 * dashboard keeps it: one without an address gets its port and its address,
 * one with an address is left as it is. Every write can be sent again, so a
 * run after a lost answer finishes the work.
 *
 * @param environment The environment as AntelopeJS Cloud lists it now
 * @throws The `CloudApiError` of a read or a write AntelopeJS Cloud refuses
 */
export async function ensureDashboard(
  api: CloudApi,
  { projectId, repository, port }: DashboardSource,
  environment: EnvironmentDetail,
): Promise<DashboardOutcome> {
  const [{ dashboard }, project] = await Promise.all([
    serviceRolesOf(api, projectId, environment),
    api.readProject(projectId),
  ]);
  if (dashboard === null) {
    await api.createService(projectId, environment.id, {
      name: DASHBOARD_SERVICE,
      appName: dashboardAppName(project.slug, environment.name),
      source: {
        type: "repository",
        repository,
        dockerfilePath: DASHBOARD_DOCKERFILE,
      },
      port,
      isPublic: true,
    });
    return "created";
  }
  if (serviceAddress(project, environment.id, dashboard) !== null) {
    return "existing";
  }
  await api.setServicePort(dashboard, port);
  await api.setServiceExposure(dashboard, true);
  return "opened";
}

/** Where the app and the dashboard of an environment answer. */
export interface EnvironmentAddresses {
  /**
   * The address of its one app service; `null` when it has none, or when the
   * environment runs no app service or several.
   */
  readonly app: string | null;
  /** The address of its dashboard, `null` when it runs none or it has no address. */
  readonly dashboard: string | null;
  /** Whether it runs a dashboard. */
  readonly hasDashboard: boolean;
  /** Whether its app services are one, so that "the app" names a service. */
  readonly hasOneApp: boolean;
}

/**
 * Reads where the app and the dashboard of each environment answer, by
 * environment id.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer
 */
export async function readAddresses(
  api: CloudApi,
  projectId: string,
  environments: readonly EnvironmentDetail[],
): Promise<Map<string, EnvironmentAddresses>> {
  const [project, roles] = await Promise.all([
    api.readProject(projectId),
    Promise.all(
      environments.map((environment) =>
        serviceRolesOf(api, projectId, environment),
      ),
    ),
  ]);
  return new Map(
    environments.map((environment, index) => {
      const { apps, dashboard } = roles[index];
      const hasOneApp = apps.length === 1;
      return [
        environment.id,
        {
          app: hasOneApp
            ? serviceAddress(project, environment.id, apps[0])
            : null,
          dashboard:
            dashboard === null
              ? null
              : serviceAddress(project, environment.id, dashboard),
          hasDashboard: dashboard !== null,
          hasOneApp,
        },
      ];
    }),
  );
}
