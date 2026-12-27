import type { CloudApi, EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { announceProject } from "../connection/announce";
import { readConnection } from "../connection/current";
import {
  badRequest,
  callOrRefuse,
  type CloudRefusals,
  conflict,
  NOT_CONNECTED,
  type Refusal,
  refuse,
  unprocessable,
} from "../connection/refusals";
import {
  apiHttpPort,
  type ProjectConfig,
  readProjectConfig,
} from "../variables/project-config";
import { environmentLabel } from "./pipeline";
import {
  appOf,
  serviceAddress,
  type ServiceRoles,
  serviceRolesOf,
} from "./roles";

const MIN_PORT = 1024;
const MAX_PORT = 65_535;

/**
 * The address the project's app can get on AntelopeJS Cloud, as its
 * `antelope.config.ts` allows: an internet-reachable one on the port its API
 * answers on (`public`), none because the file names no such port
 * (`no_port`), or none because AntelopeJS Cloud runs apps on ports 1024 to
 * 65535 only (`port_out_of_range`).
 */
export type AppAddress =
  | { readonly kind: "public"; readonly port: number }
  | { readonly kind: "no_port" }
  | { readonly kind: "port_out_of_range"; readonly port: number };

/** The address the app of a project with this config can get. */
export function appAddressOf(config: ProjectConfig): AppAddress {
  const port = apiHttpPort(config);
  if (port === null) return { kind: "no_port" };
  const isUsable =
    Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT;
  return isUsable
    ? { kind: "public", port }
    : { kind: "port_out_of_range", port };
}

/**
 * What opening an environment did: its app got its port and its address
 * (`opened`), it had an address already (`existing`), or it runs no app
 * service or several, so none can be told to be the public one
 * (`not_one_app`). The dashboard of the project is not an app service: an
 * environment that runs the API and its dashboard has one app.
 */
export type OpenOutcome = "opened" | "existing" | "not_one_app";

/** How a page refuses a failed opening of an environment. */
export const ADDRESS_REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_environment"),
  codes: new Map([
    ["cloud.errors.settings.invalid_port", badRequest("app_port_refused")],
    ["cloud.errors.settings.public_needs_port", conflict("app_needs_port")],
    ["cloud.errors.settings.subdomain_taken", conflict("app_address_taken")],
    ["cloud.errors.settings.preview_read_only", conflict("preview_read_only")],
  ]),
};

/**
 * Whether the address an environment answers on is its app's. With no
 * dashboard it is: only an app service is open to the internet. With one, the
 * address may be the dashboard's alone, so the app's own is read, or, when the
 * app cannot be told, whether the address is another than the dashboard's.
 */
async function isAppOpen(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
  roles: ServiceRoles,
): Promise<boolean> {
  if (environment.url === null) return false;
  const { dashboard } = roles;
  if (dashboard === null) return true;
  const app = appOf(roles);
  const project = await api.readProject(projectId);
  const addressOf = (serviceId: string) =>
    serviceAddress(project, environment.id, serviceId);
  return app === null
    ? addressOf(dashboard) !== environment.url
    : addressOf(app) !== null;
}

/**
 * Gives an environment without an address one: sets the port its one app
 * service listens on, then opens that service to the internet. Both writes
 * can be sent again, so a run after a lost answer finishes the opening. An
 * environment whose app has an address is left as it is, whatever its port.
 *
 * @param environment The environment as AntelopeJS Cloud lists it now
 * @param port The port the app answers on
 * @throws The `CloudApiError` of a write AntelopeJS Cloud refuses
 */
export async function openEnvironment(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
  port: number,
): Promise<OpenOutcome> {
  const roles = await serviceRolesOf(api, projectId, environment);
  if (await isAppOpen(api, projectId, environment, roles)) return "existing";
  const serviceId = appOf(roles);
  if (serviceId === null) return "not_one_app";
  await api.setServicePort(serviceId, port);
  await api.setServiceExposure(serviceId, true);
  return "opened";
}

const NOT_ONE_APP = conflict("app_not_single");
const NO_PROJECT = conflict("no_project");

const UNOPENABLE = {
  no_port: {
    refusal: conflict("app_port_unknown"),
    description:
      "antelope.config.ts gives @antelopejs/api no http server with a port. Add one, then give the environment its address.",
  },
  port_out_of_range: {
    refusal: conflict("app_port_out_of_range"),
    description:
      "AntelopeJS Cloud runs apps on ports 1024 to 65535. Change the API's port in antelope.config.ts, then give the environment its address.",
  },
} as const satisfies Record<
  Exclude<AppAddress["kind"], "public">,
  { refusal: Refusal; description: string }
>;

/**
 * The dialog that gives an environment its address: what it sets on
 * AntelopeJS Cloud and who can reach the app afterwards, or why it cannot.
 *
 * @param name The environment's name, `undefined` when the project has none such any more
 */
export function addressDialog(
  name: string | undefined,
  address: AppAddress,
): ConfirmDialogSerialized {
  if (name === undefined) {
    return serializeConfirmDialog({
      title: "This environment is gone",
      description: "AntelopeJS Cloud no longer lists it in this project.",
      blocked: true,
    });
  }
  const label = environmentLabel(name);
  if (address.kind !== "public") {
    return serializeConfirmDialog({
      title: `${label} can't get an address yet`,
      description: UNOPENABLE[address.kind].description,
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: `Give ${label} an address?`,
    description: `AntelopeJS Cloud sets its app to listen on port ${address.port}, the API's port in antelope.config.ts, and opens it to the internet on an address of its own. Anyone who has the address can reach the app. The next deployment answers there.`,
    icon: "i-ph-globe",
    confirmLabel: "Open to the internet",
  });
}

/**
 * Gives an environment of the project the tenant publishes its address, on
 * the port the project's config gives its API. The tenant's open pages then
 * read the project again.
 *
 * @throws The refusal of a config that names no usable port, of an
 * environment the project lacks, of one that runs no app or several, or of
 * a write AntelopeJS Cloud refuses.
 */
export async function giveAddress(
  tenantId: string,
  environmentId: string,
): Promise<void> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const { projectId } = stored;
  if (projectId === null) throw refuse(NO_PROJECT);
  const address = appAddressOf(await readProjectConfig());
  if (address.kind !== "public") throw refuse(UNOPENABLE[address.kind].refusal);
  const outcome = await callOrRefuse(
    stored,
    async (api) => {
      const environments = await api.environments.list(projectId);
      const environment = environments.find(({ id }) => id === environmentId);
      return environment
        ? openEnvironment(api, projectId, environment, address.port)
        : "missing";
    },
    ADDRESS_REFUSALS,
  );
  if (outcome === "missing") throw refuse(ADDRESS_REFUSALS.missing);
  if (outcome === "not_one_app") throw refuse(NOT_ONE_APP);
  await announceProject(tenantId);
}
