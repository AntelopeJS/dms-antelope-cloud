import { Get, HTTPResult, Parameter, Post } from "@antelopejs/interface-api";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { Grid, GridRow } from "@antelopejs/interface-dms/base/grid";
import { Guard } from "@antelopejs/interface-dms/base/guard";
import {
  KeyValueList,
  type KeyValueListItem,
} from "@antelopejs/interface-dms/base/key-value-list";
import { pageToolbar } from "@antelopejs/interface-dms/base/page-toolbar";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { type CloudRead, readCloud } from "../connection/cloud";
import { type BuildLogLine, readBuildLog } from "../deployments/build-log";
import {
  BUILD_LOG_QUERY,
  factItems,
  failureBanner,
  rollbackBanner,
  stepItems,
} from "../deployments/content";
import type { DeploymentDetail } from "../deployments/deployment";
import {
  announceDeployments,
  DEPLOYMENTS_TOPIC,
  follow,
} from "../deployments/follow";
import { readDeployment, rollBack } from "../deployments/ledger";
import { LIFECYCLE, STEPS } from "../deployments/lifecycle";
import { callOrRefuse, unprocessable } from "../connection/refusals";
import { DeploymentsPage } from "./deployments";
import { navigationEntry } from "./navigation";
import { deploymentPageSlug, detailPageSlug, modulePageSlug } from "./slugs";
import {
  type ProjectGate,
  projectAccess,
  projectGuard,
  readProjectGate,
  refuse,
  refuseRead,
  requireProject,
} from "./project-guard";

/** The routes of the Deployment page, relative to it. */
export const DEPLOYMENT_ROUTES = {
  gate: "/gate",
  facts: "/facts",
  steps: "/steps",
  failure: "/failure",
  rollbackBanner: "/rollback-banner",
  rollback: "/rollback",
  buildLog: "/build-log",
} as const;

/**
 * What the build log viewer reads: the end of the failed build's log, or why
 * there is none to show. `none`: no build of the deployment failed. `gone`:
 * AntelopeJS Cloud no longer serves that build's log. `unreachable`: it gave
 * no usable answer.
 */
export type BuildLogAnswer =
  | {
      readonly state: "lines";
      readonly lines: readonly BuildLogLine[];
      readonly truncated: boolean;
    }
  | { readonly state: "none" | "gone" | "unreachable" };

const ID_PARAMETER = "id";
const PAGE_PATTERN = detailPageSlug(`deployment/:${ID_PARAMETER}`);
const LIVE_MAX_RATE_S = 2;
const FACT_ROWS = 8;
const HTTP_NOT_FOUND = 404;
const ROLLBACK_REFUSALS = { missing: unprocessable("unknown_project") };

function routeUrl(path: string): string {
  return pageRoutePath(
    detailPageSlug(`deployment/{{params.${ID_PARAMETER}}}`),
    path,
  );
}

function deploymentRoute(id: string, path: string): string {
  return pageRoutePath(deploymentPageSlug(id), path);
}

function notFound(): HTTPResult {
  return new HTTPResult(HTTP_NOT_FOUND, {
    message: "$dms_antelope_cloud.errors.deployment_not_found",
  });
}

const READS_IN_FLIGHT = new Map<
  string,
  Promise<CloudRead<DeploymentDetail | null> | null>
>();

async function readDetail(
  tenantId: string,
  id: string,
): Promise<CloudRead<DeploymentDetail | null> | null> {
  const access = await projectAccess(tenantId);
  if (!access) return null;
  const read = await readCloud(access.connection, (api) =>
    readDeployment(api, access.projectId, id),
  );
  if (
    read.kind === "ok" &&
    read.value &&
    !LIFECYCLE[read.value.phase].terminal
  ) {
    follow(tenantId, access.connection, [id]);
  }
  return read;
}

function sharedDetail(
  tenantId: string,
  id: string,
): Promise<CloudRead<DeploymentDetail | null> | null> {
  const key = JSON.stringify([tenantId, id]);
  const pending = READS_IN_FLIGHT.get(key);
  if (pending) return pending;
  const read = readDetail(tenantId, id).finally(() =>
    READS_IN_FLIGHT.delete(key),
  );
  READS_IN_FLIGHT.set(key, read);
  return read;
}

async function answerFor<T>(
  tenantId: string,
  id: string,
  answer: (detail: DeploymentDetail) => T,
  empty: T,
): Promise<T | HTTPResult> {
  const read = await sharedDetail(tenantId, id);
  if (read?.kind !== "ok") return empty;
  return read.value ? answer(read.value) : notFound();
}

function liveList(title: string, path: string, skeletonCount: number) {
  return KeyValueList({
    title,
    fetchUrl: routeUrl(path),
    realtimeTopic: DEPLOYMENTS_TOPIC,
    skeletonCount,
  });
}

function liveBanner(path: string) {
  return Banner({ fetchUrl: routeUrl(path), realtimeTopic: DEPLOYMENTS_TOPIC });
}

/**
 * One deployment, live while it runs: its route from Queued to Live, why it
 * failed and what the environment still serves, its facts, and a rollback
 * of its environment to it.
 */
@RegisterPage()
export class DeploymentPage extends PageController("deployment", {
  ...navigationEntry("deployments"),
  displayName: "Deployment",
  description: "One deployment: its steps, its facts and its failure.",
  urlSlug: `deployment/:${ID_PARAMETER}`,
  hidden: true,
  parent: DeploymentsPage,
  live: { maxRate: LIVE_MAX_RATE_S },
}) {
  static toolbar = pageToolbar({ period: false });

  static deployment = projectGuard(routeUrl(DEPLOYMENT_ROUTES.gate)).child(
    "found",
    Guard({
      fetchUrl: routeUrl(DEPLOYMENT_ROUTES.facts),
      when: "notFound",
      fallback: {
        title: "No such deployment",
        description: "This project ran no deployment with this id.",
        icon: "i-ph-cloud-slash",
        actions: [
          { label: "All deployments", to: modulePageSlug("deployments") },
        ],
      },
    })
      .child("failure", liveBanner(DEPLOYMENT_ROUTES.failure))
      .child(
        "build-log",
        CustomComponent("AntelopeCloudBuildLog")
          .options({
            fetchUrl: routeUrl(DEPLOYMENT_ROUTES.buildLog),
            routePattern: PAGE_PATTERN,
            openQuery: BUILD_LOG_QUERY,
          })
          .meta({
            name: "$dms_antelope_cloud.build_log.name",
            description: "$dms_antelope_cloud.build_log.description",
            icon: "i-ph-terminal-window",
          }),
      )
      .child("rollback", liveBanner(DEPLOYMENT_ROUTES.rollbackBanner))
      .child(
        "content",
        Grid().child(
          "row",
          GridRow()
            .child(
              "steps",
              liveList("Route", DEPLOYMENT_ROUTES.steps, STEPS.length),
            )
            .child(
              "facts",
              liveList("Details", DEPLOYMENT_ROUTES.facts, FACT_ROWS),
            ),
        ),
      ),
  );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  @Get(DEPLOYMENT_ROUTES.gate)
  async gate(): Promise<ProjectGate> {
    return readProjectGate(this.tenantId);
  }

  @Get(DEPLOYMENT_ROUTES.facts)
  async facts(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<{ items: KeyValueListItem[] } | HTTPResult> {
    return answerFor(
      this.tenantId,
      id,
      (detail) => ({
        items: [
          ...factItems(detail),
          {
            id: "logs",
            label: "Logs",
            value: `View ${detail.environment.name} logs`,
            type: "link",
            to: `${modulePageSlug("logs")}?environment=${encodeURIComponent(detail.environment.id)}`,
          },
        ],
      }),
      { items: [] },
    );
  }

  @Get(DEPLOYMENT_ROUTES.steps)
  async steps(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<{ items: KeyValueListItem[] } | HTTPResult> {
    return answerFor(
      this.tenantId,
      id,
      (detail) => ({ items: stepItems(detail) }),
      { items: [] },
    );
  }

  @Get(DEPLOYMENT_ROUTES.failure)
  async failure(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<BannerContent | null | HTTPResult> {
    return answerFor(
      this.tenantId,
      id,
      (detail) => failureBanner(detail, deploymentPageSlug(detail.id)),
      null,
    );
  }

  /**
   * The end of the log of the deployment's failed build, read from
   * AntelopeJS Cloud each time the viewer asks. Nothing is read from the
   * Cloud's logs for a deployment whose builds did not fail.
   */
  @Get(DEPLOYMENT_ROUTES.buildLog)
  async buildLog(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<BuildLogAnswer | HTTPResult> {
    const access = await projectAccess(this.tenantId);
    const detail = await sharedDetail(this.tenantId, id);
    if (detail?.kind === "revoked" || detail?.kind === "forbidden") {
      throw refuseRead(detail);
    }
    if (!access || detail?.kind !== "ok") return { state: "unreachable" };
    if (!detail.value) return notFound();
    const buildId = detail.value.failure?.buildId ?? null;
    if (buildId === null) return { state: "none" };
    const log = await readCloud(access.connection, (api) =>
      readBuildLog(api, buildId),
    );
    if (log.kind === "ok") return { state: "lines", ...log.value };
    if (log.kind === "revoked" || log.kind === "forbidden") {
      throw refuseRead(log);
    }
    return { state: log.kind === "missing" ? "gone" : "unreachable" };
  }

  @Get(DEPLOYMENT_ROUTES.rollbackBanner)
  async readRollbackBanner(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<BannerContent | null | HTTPResult> {
    return answerFor(
      this.tenantId,
      id,
      (detail) =>
        rollbackBanner(
          detail,
          deploymentRoute(detail.id, DEPLOYMENT_ROUTES.rollback),
        ),
      null,
    );
  }

  /**
   * Rolls the deployment's environment back to it. Answers `{}` once every
   * service moved. A refused plan, and a rollback that moved some services
   * only (`rollback_partial`: pressing it again finishes it), answer 409
   * with the refusal's key.
   */
  @Post(DEPLOYMENT_ROUTES.rollback)
  async rollback(
    @Parameter(ID_PARAMETER, "param") id: string,
  ): Promise<object> {
    const access = await requireProject(this.tenantId);
    const outcome = await callOrRefuse(
      access.connection,
      (api) => rollBack(api, access.projectId, id),
      ROLLBACK_REFUSALS,
    ).finally(() => announceDeployments(this.tenantId));
    if (outcome.kind === "refused") throw refuse(outcome.reason);
    if (outcome.kind === "partial") throw refuse("rollback_partial");
    return {};
  }
}
