import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { announceProject } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import {
  callOrRefuse,
  conflict,
  NOT_CONNECTED,
  refuse,
} from "../connection/refusals";
import { readPublishedRepository } from "../connection/repository";
import { connections } from "../connection/store";
import { environmentLabel } from "../environments/pipeline";
import {
  DASHBOARD_DOCKERFILE,
  type DashboardBuild,
  readDashboardBuild,
} from "./dockerfile";
import {
  DASHBOARD_REFUSALS,
  type EnvironmentAddresses,
  ensureDashboard,
  readAddresses,
} from "./service";

const NO_PROJECT = conflict("no_project");
const NO_DOCKERFILE = conflict("dashboard_dockerfile_missing");
const PORT_OUT_OF_RANGE = conflict("dashboard_port_out_of_range");
const NO_GITHUB_REMOTE = conflict("no_github_remote");

/**
 * What the Environments page shows of the dashboards: where the app and the
 * dashboard of each environment answer, and whether the project has a
 * dashboard to add where an environment runs none.
 */
export interface Dashboards {
  /** By environment id; an environment AntelopeJS Cloud did not answer for has no entry. */
  readonly addresses: ReadonlyMap<string, EnvironmentAddresses>;
  /** Whether the work tree the module publishes has `frontend.Dockerfile`. */
  readonly hasDockerfile: boolean;
}

/**
 * Reads the dashboards of the tenant's environments. When AntelopeJS Cloud
 * does not answer, the addresses are left out: the page then shows the
 * environments as AntelopeJS Cloud listed them, and offers no dashboard.
 */
export async function readDashboards(
  tenantId: string,
  environments: readonly EnvironmentDetail[],
): Promise<Dashboards> {
  const [stored, build] = await Promise.all([
    connections().read(tenantId),
    readDashboardBuild(),
  ]);
  const projectId = stored?.state === "connected" ? stored.projectId : null;
  if (stored?.state !== "connected" || projectId === null) {
    return { addresses: new Map(), hasDockerfile: build !== null };
  }
  const read = await readCloud(stored, (api) =>
    readAddresses(api, projectId, environments),
  );
  return {
    addresses: read.kind === "ok" ? read.value : new Map(),
    hasDockerfile: build !== null,
  };
}

/**
 * The dialog that gives an environment its dashboard: what it creates on
 * AntelopeJS Cloud and who can reach it afterwards, or why it cannot.
 *
 * @param name The environment's name, `undefined` when the project has none such any more
 * @param build How the work tree builds the dashboard, `null` without a `frontend.Dockerfile`
 */
export function dashboardDialog(
  name: string | undefined,
  build: DashboardBuild | null,
): ConfirmDialogSerialized {
  if (name === undefined) {
    return serializeConfirmDialog({
      title: "This environment is gone",
      description: "AntelopeJS Cloud no longer lists it in this project.",
      blocked: true,
    });
  }
  const label = environmentLabel(name);
  if (build === null) {
    return serializeConfirmDialog({
      title: `${label} can't get a dashboard yet`,
      description: `The repository has no ${DASHBOARD_DOCKERFILE} at its root. Add the one of the DMS starter, then add the dashboard.`,
      blocked: true,
    });
  }
  if (build.kind !== "public") {
    return serializeConfirmDialog({
      title: `${label} can't get a dashboard yet`,
      description: `${DASHBOARD_DOCKERFILE} exposes port ${build.port}. AntelopeJS Cloud runs services on ports 1024 to 65535. Change its EXPOSE, then add the dashboard.`,
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: `Add the dashboard to ${label}?`,
    description: `AntelopeJS Cloud creates a second service in ${label}, built from the repository by ${DASHBOARD_DOCKERFILE}. It listens on port ${build.port} and is open to the internet on an address of its own. The next version published to ${label} builds it.`,
    icon: "i-ph-layout",
    confirmLabel: "Add the dashboard",
  });
}

/**
 * Gives an environment of the project the tenant publishes its dashboard,
 * built by the `frontend.Dockerfile` of the work tree the module publishes.
 * The tenant's open pages then read the project again.
 *
 * @throws The refusal of a work tree without that Dockerfile or with one
 * that exposes a port AntelopeJS Cloud runs no service on, of a repository
 * without a GitHub remote, of an environment the project lacks, or of a
 * write AntelopeJS Cloud refuses.
 */
export async function addDashboard(
  tenantId: string,
  environmentId: string,
): Promise<void> {
  const stored = await connections().read(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const { projectId } = stored;
  if (projectId === null) throw refuse(NO_PROJECT);
  const [build, { remote }] = await Promise.all([
    readDashboardBuild(),
    readPublishedRepository(),
  ]);
  if (build === null) throw refuse(NO_DOCKERFILE);
  if (build.kind !== "public") throw refuse(PORT_OUT_OF_RANGE);
  if (!remote?.webUrl) throw refuse(NO_GITHUB_REMOTE);
  const source = { projectId, repository: remote.label, port: build.port };
  const outcome = await callOrRefuse(
    stored,
    async (api) => {
      const environments = await api.environments.list(projectId);
      const environment = environments.find(({ id }) => id === environmentId);
      return environment
        ? ensureDashboard(api, source, environment)
        : "missing";
    },
    DASHBOARD_REFUSALS,
  );
  if (outcome === "missing") throw refuse(DASHBOARD_REFUSALS.missing);
  await announceProject(tenantId);
}
