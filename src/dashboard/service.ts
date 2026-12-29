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
  serviceAppName,
  serviceRolesOf,
} from "../environments/roles";
import { DASHBOARD_DOCKERFILE } from "./dockerfile";

/**
 * What giving an environment its dashboard did: the service was created,
 * built by `frontend.Dockerfile` and open to the internet (`created`); it
 * existed without an address and got one (`opened`); or it existed with its
 * address and is left as it is (`existing`).
 */
export type DashboardOutcome = "created" | "opened" | "existing";

/** What AntelopeJS Cloud answers a service past what the workspace's plan includes in an environment. */
export const SERVICE_LIMIT = "cloud.errors.limits.services_per_environment";

/**
 * The refusals of a dashboard that stop the setup. {@link SERVICE_LIMIT} is
 * not one: only the first build needs the dashboard.
 */
export const DASHBOARD_SETUP_REFUSALS = {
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
} satisfies CloudRefusals;

/** How a page refuses a failed creation or opening of a dashboard. */
export const DASHBOARD_REFUSALS: CloudRefusals = {
  ...DASHBOARD_SETUP_REFUSALS,
  codes: new Map([
    ...DASHBOARD_SETUP_REFUSALS.codes,
    [SERVICE_LIMIT, conflict("dashboard_service_limit")],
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

/**
 * The application name a dashboard is created under, which is where its
 * address starts: see {@link serviceAppName}.
 */
export function dashboardAppName(
  projectSlug: string,
  environmentName: string,
): string {
  return serviceAppName(projectSlug, environmentName, DASHBOARD_SERVICE);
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
