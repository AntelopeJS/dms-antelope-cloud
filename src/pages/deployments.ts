import {
  Get,
  HTTPResult,
  Parameter,
  type QueryValue,
} from "@antelopejs/interface-api";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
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
import { cloudSettings } from "../config";
import { type CloudRead, readCloud } from "../connection/cloud";
import { sharedReads } from "../connection/shared-reads";
import {
  type CloudGap,
  followingSteps,
  type PublishSteps,
  type ReleaseLookup,
  unavailableSteps,
  untrackedSteps,
  waitingSteps,
} from "../deployments/cloud-steps";
import {
  type DeploymentRows,
  deploymentRow,
  type RowLinks,
  selectRows,
} from "../deployments/content";
import type { Deployment } from "../deployments/deployment";
import { DEPLOYMENTS_TOPIC, follow } from "../deployments/follow";
import { readDeployments } from "../deployments/ledger";
import { LIFECYCLE } from "../deployments/lifecycle";
import {
  type EnvironmentsLive,
  environmentsLive,
  environmentsUnavailable,
} from "../deployments/live";
import { readPublish } from "../deployments/publish-read";
import { readRepository } from "../git/repository";
import { publishedVersionOf } from "../git/versions";
import { navigationEntry } from "./navigation";
import { queryText } from "./query";
import { deploymentPageSlug, modulePageSlug } from "./slugs";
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
  environments: "/environments",
} as const;

/** What the Cloud has nothing to show for after a read of the project gave no value. */
const READ_GAPS: Readonly<
  Record<Exclude<CloudRead<unknown>["kind"], "ok">, CloudGap>
> = {
  revoked: "not_connected",
  missing: "no_project",
  forbidden: "forbidden",
  unreachable: "unreachable",
};

const LIVE_MAX_RATE_S = 2;
const NO_ROWS: DeploymentRows = { results: [], total: 0 };
const RUNNING_LABELS = Object.values(LIFECYCLE)
  .filter(({ stage }) => stage === "active")
  .map(({ label }) => label);

function route(path: string): string {
  return pageRoutePath(modulePageSlug("deployments"), path);
}

const LINKS: RowLinks = {
  detail: deploymentPageSlug,
  logs: (environmentId) =>
    `${modulePageSlug("logs")}?environment=${encodeURIComponent(environmentId)}`,
};

const NO_RELEASE: ReleaseLookup = () => null;

const shareDeployments = sharedReads<CloudRead<readonly Deployment[]>>();

/** Names a commit by the published version tagged on it, read from the repository; none when it cannot be read. */
async function readReleaseLookup(): Promise<ReleaseLookup> {
  const read = await readRepository(
    cloudSettings().repositoryPath,
    "recent",
  ).catch(() => null);
  if (read?.kind !== "read") return NO_RELEASE;
  return (commit) => publishedVersionOf(read.snapshot, commit);
}

function missingParameters(): HTTPResult {
  return new HTTPResult(400, {
    message: "$dms_antelope_cloud.errors.publish_parameters_missing",
  });
}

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

  static live = CustomComponent("AntelopeCloudDashboardEnvironments")
    .options({
      fetchUrl: route(DEPLOYMENTS_ROUTES.environments),
      deploymentsUrl: modulePageSlug("deployments"),
    })
    .meta({
      name: "$dms_antelope_cloud.dashboard_environments.name",
      description: "$dms_antelope_cloud.dashboard_environments.description",
      icon: "i-ph-rocket-launch",
    });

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
   * The rows the table's filters let through. The table asks for its rows and
   * for the counter of each tab at once, and those requests share one read.
   * Following the deployments still running keeps the page live; a failed
   * read answers no row, and the Connection page says why.
   */
  @Get(DEPLOYMENTS_ROUTES.list)
  async list(
    @Parameter("filter_stage", "query") stage: QueryValue,
    @Parameter("filter_environmentId", "query")
    environmentId: QueryValue,
    @Parameter("filter_triggerKind", "query") triggerKind: QueryValue,
  ): Promise<DeploymentRows> {
    const access = await projectAccess(this.tenantId);
    if (!access) return NO_ROWS;
    const { connection, projectId } = access;
    const read = await shareDeployments(connection, () =>
      readCloud(connection, (api) => readDeployments(api, projectId)),
    );
    if (read.kind !== "ok") return NO_ROWS;
    follow(
      this.tenantId,
      connection,
      read.value
        .filter(({ phase }) => !LIFECYCLE[phase].terminal)
        .map(({ id }) => id),
    );
    const rows = read.value.map((one) => deploymentRow(one, LINKS));
    return selectRows(rows, {
      stage: queryText(stage),
      environmentId: queryText(environmentId),
      triggerKind: queryText(triggerKind),
    });
  }

  /**
   * The four Cloud steps of a publish that pushed `commit` to the branch of
   * the environment named `environment`: why they cannot be followed,
   * `waiting` until the Cloud runs a deployment of the commit, then that
   * deployment's steps, and what visitors see once it failed.
   */
  @Get(DEPLOYMENTS_ROUTES.publishSteps)
  async readPublishSteps(
    @Parameter("environment", "query") environment: QueryValue,
    @Parameter("commit", "query") commit: QueryValue,
  ): Promise<PublishSteps> {
    const name = queryText(environment);
    const sha = queryText(commit);
    if (!name || !sha) throw missingParameters();
    const access = await projectAccess(this.tenantId);
    if (!access) return unavailableSteps("not_connected");
    const read = await readCloud(access.connection, (api) =>
      readPublish(api, access.projectId, name, sha),
    );
    if (read.kind !== "ok") return unavailableSteps(READ_GAPS[read.kind]);
    const found = read.value;
    if (found.kind === "untracked") return untrackedSteps(found.branch);
    if (found.kind === "waiting") return waitingSteps();
    return followingSteps(
      found.followed,
      LINKS.detail(found.followed.deployment.id),
      readReleaseLookup,
    );
  }

  /** Each environment of the project with the version it serves, for the "What's live" widget. */
  @Get(DEPLOYMENTS_ROUTES.environments)
  async readEnvironments(): Promise<EnvironmentsLive> {
    const access = await projectAccess(this.tenantId);
    if (!access) return environmentsUnavailable("not_connected");
    const read = await readCloud(access.connection, (api) =>
      api.environments.list(access.projectId),
    );
    if (read.kind !== "ok")
      return environmentsUnavailable(READ_GAPS[read.kind]);
    return environmentsLive(read.value, await readReleaseLookup(), LINKS.logs);
  }
}
