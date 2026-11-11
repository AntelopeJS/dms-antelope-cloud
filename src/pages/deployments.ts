import { Get, Parameter } from "@antelopejs/interface-api";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { pageToolbar } from "@antelopejs/interface-dms/base/page-toolbar";
import {
  DefaultDisplays,
  TableView,
} from "@antelopejs/interface-dms/base/table-view";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { readCloud } from "../connection/cloud";
import {
  type DeploymentRows,
  deploymentRow,
  type PublishSteps,
  publishSteps,
  type RowLinks,
  selectRows,
} from "../deployments/content";
import { DEPLOYMENTS_TOPIC, follow } from "../deployments/follow";
import { readCommitDeployment, readDeployments } from "../deployments/ledger";
import { LIFECYCLE } from "../deployments/lifecycle";
import { navigationEntry } from "./navigation";
import { detailPageSlug, modulePageSlug } from "./slugs";
import {
  type ProjectGate,
  projectAccess,
  projectGuard,
  readProjectGate,
} from "./project-guard";

/** The routes of the Deployments page, relative to it. */
export const DEPLOYMENTS_ROUTES = {
  gate: "/gate",
  list: "/list",
  publishSteps: "/publish-steps",
} as const;

const LIVE_MAX_RATE_S = 2;
const NO_ROWS: DeploymentRows = { results: [], total: 0 };
const RUNNING_LABELS = Object.values(LIFECYCLE)
  .filter(({ stage }) => stage === "active")
  .map(({ label }) => label);

function route(path: string): string {
  return pageRoutePath(modulePageSlug("deployments"), path);
}

const LINKS: RowLinks = {
  detail: (deploymentId) =>
    `${detailPageSlug("deployment")}/${encodeURIComponent(deploymentId)}`,
  logs: (environmentId) =>
    `${modulePageSlug("logs")}?environment=${encodeURIComponent(environmentId)}`,
};

function text(name: string, order: number) {
  return { name, type: new DefaultDataTypes.StringType(), order };
}

function hidden(name: string, order: number) {
  return { ...text(name, order), isVisible: false, filterable: true };
}

function tab(id: string, label: string, accessorKey: string, value: string) {
  return { id, label, filter: { accessorKey, mode: "is", value } };
}

/**
 * Every deployment AntelopeJS Cloud ran for the connected project, newest
 * first, live while one runs: In progress, Failed and Rollbacks tabs, an
 * environment filter from `?environment=`, and a search.
 */
@RegisterPage()
export class DeploymentsPage extends PageController("deployments", {
  ...navigationEntry("deployments"),
  live: { maxRate: LIVE_MAX_RATE_S },
}) {
  static toolbar = pageToolbar({ period: false });

  static deployments = projectGuard(route(DEPLOYMENTS_ROUTES.gate)).child(
    "table",
    TableView.fromSource({
      fetchUrl: route(DEPLOYMENTS_ROUTES.list),
      rowIdKey: "id",
      rowClick: "single",
      realtimeTopic: DEPLOYMENTS_TOPIC,
      searchPlaceholder: "Search deployments",
      capabilities: { filter: true },
      columns: {
        name: {
          ...text("Deployment", 0),
          display: new DefaultDisplays.TwoLineDisplay({ subField: "source" }),
        },
        environment: text("Environment", 1),
        status: {
          ...text("Status", 2),
          display: new DefaultDisplays.StatusPillDisplay({
            toneField: "statusTone",
            liveValues: RUNNING_LABELS,
          }),
        },
        trigger: text("Trigger", 3),
        startedAt: {
          name: "Started",
          type: new DefaultDataTypes.DateType(),
          order: 4,
          sortable: true,
        },
        durationSeconds: {
          name: "Duration",
          type: new DefaultDataTypes.NumberType(),
          display: new DefaultDisplays.DurationDisplay({ unit: "s" }),
          order: 5,
        },
        stage: hidden("Stage", 6),
        environmentId: hidden("Environment id", 7),
        triggerKind: hidden("Trigger kind", 8),
      },
      tabs: [
        tab("active", "In progress", "stage", "active"),
        tab("failed", "Failed", "stage", "failed"),
        tab("rollbacks", "Rollbacks", "triggerKind", "rollback"),
      ],
      queryParamFilters: {
        environment: { field: "environmentId", visible: true },
      },
      rowActions: {
        custom: [
          {
            label: "Open {name}",
            icon: "i-ph-arrow-right",
            target: { type: "page", url: "{{row.href}}" },
            isDefault: true,
          },
          {
            label: "View logs",
            icon: "i-ph-terminal-window",
            target: { type: "page", url: "{{row.logsHref}}" },
          },
        ],
      },
      emptyStates: {
        firstRun: {
          title: "No deployment yet",
          description:
            "AntelopeJS Cloud lists here each deployment of this project once an environment builds.",
          icon: "i-ph-cloud-arrow-up",
        },
      },
    }),
  );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  @Get(DEPLOYMENTS_ROUTES.gate)
  async gate(): Promise<ProjectGate> {
    return readProjectGate(this.tenantId);
  }

  /**
   * The rows the table's filters let through. Following the deployments
   * still running keeps the page live; a failed read answers no row, and
   * the Connection page says why.
   */
  @Get(DEPLOYMENTS_ROUTES.list)
  async list(
    @Parameter("filter_stage", "query") stage: string | undefined,
    @Parameter("filter_environmentId", "query")
    environmentId: string | undefined,
    @Parameter("filter_triggerKind", "query") triggerKind: string | undefined,
  ): Promise<DeploymentRows> {
    const access = await projectAccess(this.tenantId);
    if (!access) return NO_ROWS;
    const read = await readCloud(access.connection, (api) =>
      readDeployments(api, access.projectId),
    );
    if (read.kind !== "ok") return NO_ROWS;
    follow(
      this.tenantId,
      access.connection,
      read.value
        .filter(({ phase }) => !LIFECYCLE[phase].terminal)
        .map(({ id }) => id),
    );
    const rows = read.value.map((one) => deploymentRow(one, LINKS));
    return selectRows(rows, { stage, environmentId, triggerKind });
  }

  /**
   * The four Cloud steps of a publish that pushed `commit` to the branch of
   * `environment`: `waiting` until the Cloud picks the commit up.
   */
  @Get(DEPLOYMENTS_ROUTES.publishSteps)
  async readPublishSteps(
    @Parameter("environment", "query") environmentId: string | undefined,
    @Parameter("commit", "query") commit: string | undefined,
  ): Promise<PublishSteps> {
    const access = await projectAccess(this.tenantId);
    if (!access || !environmentId || !commit) return publishSteps(null);
    const read = await readCloud(access.connection, (api) =>
      readCommitDeployment(api, access.projectId, environmentId, commit),
    );
    return publishSteps(read.kind === "ok" ? read.value : null);
  }
}
