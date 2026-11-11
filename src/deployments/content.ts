import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type {
  CommitDeployment,
  Deployment,
  DeploymentDetail,
  RollbackPlan,
  Trigger,
} from "./deployment";
import {
  LIFECYCLE,
  type Stage,
  type StepId,
  type StepState,
  stepsOf,
  type Tone,
} from "./lifecycle";

/** Where a row's links lead: its detail page and the Logs page of its environment. */
export interface RowLinks {
  readonly detail: (deploymentId: string) => string;
  readonly logs: (environmentId: string) => string;
}

/** A row of the Deployments table. `stage`, `environmentId` and `triggerKind` back its filters. */
export interface DeploymentRow {
  readonly id: string;
  /** `#42`, or `—` when the Cloud API gives no number. */
  readonly name: string;
  /** `env/preview @ 3f9c2e1`, null when the Cloud API names no source. */
  readonly source: string | null;
  readonly environmentId: string;
  readonly environment: string;
  readonly status: string;
  readonly statusTone: Tone;
  readonly stage: Stage;
  readonly trigger: string | null;
  readonly triggerKind: Trigger | "unknown";
  readonly startedAt: string | null;
  readonly durationSeconds: number | null;
  readonly href: string;
  readonly logsHref: string;
}

/** What the Deployments table's list route answers. */
export interface DeploymentRows {
  readonly results: DeploymentRow[];
  readonly total: number;
}

/** The fields the Deployments table filters on, by `filter_<field>`. */
export type RowFilters = Partial<
  Record<"stage" | "environmentId" | "triggerKind", string>
>;

const SHORT_SHA = 7;
const MS_PER_SECOND = 1000;

const TRIGGER_LABELS: Readonly<Record<Trigger, string>> = {
  push: "Push",
  promotion: "Promotion",
  rollback: "Rollback",
  upload: "Upload",
  restart: "Restart",
};

const STEP_LABELS: Readonly<Record<StepId, string>> = {
  queued: "Queued",
  build: "Build image",
  check: "Health check",
  switch: "Switch traffic",
  live: "Live",
};

const STEP_STATES: Readonly<
  Record<StepState, { readonly label: string; readonly tone: Tone }>
> = {
  done: { label: "Done", tone: "success" },
  current: { label: "In progress", tone: "info" },
  todo: { label: "Waiting", tone: "neutral" },
  failed: { label: "Failed", tone: "error" },
  skipped: { label: "Not attempted", tone: "neutral" },
};

function shortSha(commit: string): string {
  return commit.slice(0, SHORT_SHA);
}

function nameOf(deployment: Deployment): string {
  return deployment.number === null ? "—" : `#${deployment.number}`;
}

function sourceOf({ branch, commit }: Deployment): string | null {
  if (commit === null) return branch;
  return branch === null ? shortSha(commit) : `${branch} @ ${shortSha(commit)}`;
}

function durationOf({ startedAt, finishedAt }: Deployment): number | null {
  if (startedAt === null || finishedAt === null) return null;
  return Math.round(
    (finishedAt.getTime() - startedAt.getTime()) / MS_PER_SECOND,
  );
}

/** One deployment as a row of the Deployments table. */
export function deploymentRow(
  deployment: Deployment,
  links: RowLinks,
): DeploymentRow {
  const row = LIFECYCLE[deployment.phase];
  return {
    id: deployment.id,
    name: nameOf(deployment),
    source: sourceOf(deployment),
    environmentId: deployment.environment.id,
    environment: deployment.environment.name,
    status: row.label,
    statusTone: row.tone,
    stage: row.stage,
    trigger:
      deployment.trigger === null ? null : TRIGGER_LABELS[deployment.trigger],
    triggerKind: deployment.trigger ?? "unknown",
    startedAt: deployment.startedAt?.toISOString() ?? null,
    durationSeconds: durationOf(deployment),
    href: links.detail(deployment.id),
    logsHref: links.logs(deployment.environment.id),
  };
}

/** The value a `filter_<field>=<mode>:<value>` query parameter compares, as a set of values. */
function filterValues(raw: string | undefined): ReadonlySet<string> | null {
  if (raw === undefined || raw === "") return null;
  const separator = raw.indexOf(":");
  return new Set(raw.slice(separator + 1).split(","));
}

/** The rows that pass every filter the table sent; the browser searches, sorts and pages them. */
export function selectRows(
  rows: readonly DeploymentRow[],
  filters: RowFilters,
): DeploymentRows {
  const checks = [
    { field: "stage", values: filterValues(filters.stage) },
    { field: "environmentId", values: filterValues(filters.environmentId) },
    { field: "triggerKind", values: filterValues(filters.triggerKind) },
  ] as const;
  const results = rows.filter((row) =>
    checks.every(({ field, values }) => values?.has(row[field]) ?? true),
  );
  return { results, total: results.length };
}

function servicesLine(detail: DeploymentDetail): string {
  return detail.revisions
    .map(
      ({ serviceName, revisionNumber }) => `${serviceName} r${revisionNumber}`,
    )
    .join(" · ");
}

/** The facts of one deployment: where, what, when. */
export function factItems(detail: DeploymentDetail): KeyValueListItem[] {
  const row = LIFECYCLE[detail.phase];
  const items: KeyValueListItem[] = [
    { id: "environment", label: "Environment", value: detail.environment.name },
    {
      id: "status",
      label: "Status",
      value: row.label,
      type: "status",
      tone: row.tone,
    },
    { id: "number", label: "Deployment", value: nameOf(detail) },
    {
      id: "trigger",
      label: "Trigger",
      value: detail.trigger === null ? "—" : TRIGGER_LABELS[detail.trigger],
    },
    detail.commit === null
      ? { id: "commit", label: "Commit", value: "—" }
      : {
          id: "commit",
          label: "Commit",
          value: shortSha(detail.commit),
          type: "mono",
          copyValue: detail.commit,
        },
    { id: "branch", label: "Branch", value: detail.branch ?? "—" },
    {
      id: "started",
      label: "Started",
      value: detail.startedAt?.toISOString() ?? null,
      type: detail.startedAt ? "date" : "text",
    },
  ];
  const services = servicesLine(detail);
  if (services !== "") {
    items.push({ id: "services", label: "Services", value: services });
  }
  return items;
}

function stepDetail(
  detail: DeploymentDetail,
  id: StepId,
  state: StepState,
): string | undefined {
  if (state === "current" && id === "queued" && detail.queuePosition !== null) {
    return `Position ${detail.queuePosition} in the queue`;
  }
  if (state === "failed") return detail.failure?.summary ?? undefined;
  return undefined;
}

/** One status row per step of the deployment's route. */
export function stepItems(detail: DeploymentDetail): KeyValueListItem[] {
  return stepsOf(detail).map(({ id, state }) => {
    const shown = STEP_STATES[state];
    const item: KeyValueListItem = {
      id,
      label: STEP_LABELS[id],
      value: shown.label,
      type: "status",
      tone: shown.tone,
    };
    const note = stepDetail(detail, id, state);
    if (note !== undefined) item.detail = note;
    return item;
  });
}

function stillServing(detail: DeploymentDetail): string {
  const environment = detail.environment.name;
  if (detail.serving === null)
    return `${environment} serves no deployment yet.`;
  return `${environment} still serves #${detail.serving.number}.`;
}

/**
 * Null unless the deployment failed or was cancelled. It says the step it
 * stopped at, the build's summary, and what the environment still serves.
 */
export function failureBanner(detail: DeploymentDetail): BannerContent | null {
  if (detail.phase === "cancelled") {
    return {
      tone: "warning",
      title: "This deployment was cancelled",
      description: stillServing(detail),
    };
  }
  if (detail.phase !== "failed" || detail.failure === null) return null;
  const { step, summary, platform } = detail.failure;
  const retry = platform
    ? " AntelopeJS Cloud failed, not your code: deploy the same commit again."
    : "";
  return {
    tone: "error",
    title: `Failed at ${STEP_LABELS[step]}`,
    description: `${summary === null ? "" : `${summary}. `}${stillServing(detail)}${retry}`,
  };
}

function readyBanner(
  detail: DeploymentDetail,
  plan: Extract<RollbackPlan, { kind: "ready" }>,
  rollbackUrl: string,
): BannerContent {
  const services = plan.moves.map(({ serviceName }) => serviceName).join(", ");
  const name = nameOf(detail);
  return {
    tone: "info",
    icon: "i-ph-arrow-counter-clockwise",
    title: `Roll ${plan.environmentName} back to ${name}`,
    description: `Puts ${services} back on the revisions ${name} shipped.`,
    actions: [
      {
        label: "Roll back",
        icon: "i-ph-arrow-counter-clockwise",
        target: {
          type: "api",
          url: rollbackUrl,
          method: "POST",
          successMessage: `${plan.environmentName} is back on ${name}`,
        },
        confirm: {
          title: `Roll ${plan.environmentName} back to ${name}?`,
          description: `${services} go back to the revisions of ${name}. Its traffic switches at once.`,
          icon: "i-ph-arrow-counter-clockwise",
          color: "warning",
          confirmLabel: "Roll back",
        },
      },
    ],
  };
}

/**
 * Null unless the deployment went live and its environment serves another
 * one now. A ready plan gives a Roll back button that confirms first; a
 * refused one says why, with the refusal the button would answer.
 */
export function rollbackBanner(
  detail: DeploymentDetail,
  rollbackUrl: string,
): BannerContent | null {
  if (detail.phase !== "superseded") return null;
  const plan = detail.rollback;
  if (plan.kind === "ready") return readyBanner(detail, plan, rollbackUrl);
  return {
    tone: "info",
    title: "No rollback to this deployment",
    description: `$dms_antelope_cloud.errors.${plan.reason}`,
  };
}

/** A Cloud step of a publish, as PR #3's publish route draws it. */
type PublishStepId = "provision" | "build" | "health" | "switch";

/** How a Cloud step of a publish stands. */
type PublishStepStatus = "todo" | "running" | "done" | "skipped" | "failed";

/** The Cloud steps of one publish: `waiting` until the Cloud picks its commit up. */
export interface PublishSteps {
  readonly state: "waiting" | "following";
  readonly deploymentId: string | null;
  readonly steps: readonly {
    readonly id: PublishStepId;
    readonly status: PublishStepStatus;
  }[];
}

const PUBLISH_STEPS: Readonly<
  Record<Exclude<PublishStepId, "provision">, StepId>
> = {
  build: "build",
  health: "check",
  switch: "switch",
};

const PUBLISH_STATUSES: Readonly<Record<StepState, PublishStepStatus>> = {
  done: "done",
  current: "running",
  todo: "todo",
  failed: "failed",
  skipped: "skipped",
};

const WAITING: PublishSteps = {
  state: "waiting",
  deploymentId: null,
  steps: [
    { id: "provision", status: "todo" },
    { id: "build", status: "todo" },
    { id: "health", status: "todo" },
    { id: "switch", status: "todo" },
  ],
};

/**
 * The four Cloud steps of a publish, read from the deployment of its
 * commit. No Cloud signal reports provisioning: it is skipped once the
 * deployment left the queue, and waits before.
 */
export function publishSteps(found: CommitDeployment | null): PublishSteps {
  if (found === null) return WAITING;
  const states = new Map(stepsOf(found).map(({ id, state }) => [id, state]));
  const status = (id: StepId) => PUBLISH_STATUSES[states.get(id) ?? "todo"];
  return {
    state: "following",
    deploymentId: found.id,
    steps: [
      {
        id: "provision",
        status: status("queued") === "running" ? "todo" : "skipped",
      },
      { id: "build", status: status(PUBLISH_STEPS.build) },
      { id: "health", status: status(PUBLISH_STEPS.health) },
      { id: "switch", status: status(PUBLISH_STEPS.switch) },
    ],
  };
}
