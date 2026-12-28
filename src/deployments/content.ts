import type { NullPrototype } from "../null-prototype";
import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type {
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

const FILTER_FIELDS = ["stage", "environmentId", "triggerKind"] as const;

/**
 * The filters the Deployments table sends on each field, by
 * `filter_<field>=<mode>:<value>`: several on one field when the open tab or
 * the page's URL filters it too.
 */
export type RowFilters = Readonly<
  Record<(typeof FILTER_FIELDS)[number], readonly string[]>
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

type Comparison = (text: string, value: string) => boolean;

const isOneOf: Comparison = (text, value) => value.split(",").includes(text);

const contains: Comparison = (text, value) =>
  text.toLowerCase().includes(value.toLowerCase());

/** The modes the DMS offers on a text column. No row leaves a filtered field empty. */
const FILTER_MODES: ReadonlyMap<string, Comparison> = new Map([
  ["is", isOneOf],
  ["is_not", (text, value) => !isOneOf(text, value)],
  ["contains", contains],
  ["not_contains", (text, value) => !contains(text, value)],
  ["is_empty", () => false],
  ["is_not_empty", () => true],
]);

/** Whether `text` passes a filter: an empty one keeps every row, and one that names no known mode compares with `is`. */
function passes(text: string, filter: string): boolean {
  if (filter === "") return true;
  const separator = filter.indexOf(":");
  const mode = filter.slice(0, Math.max(separator, 0));
  const compare = FILTER_MODES.get(mode) ?? isOneOf;
  return compare(text, filter.slice(separator + 1));
}

/** The rows that pass every filter the table sent; the browser searches, sorts and pages them. */
export function selectRows(
  rows: readonly DeploymentRow[],
  filters: RowFilters,
): DeploymentRows {
  const results = rows.filter((row) =>
    FILTER_FIELDS.every((field) =>
      filters[field].every((filter) => passes(row[field], filter)),
    ),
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

/** How a failure names the step a deployment stopped at. */
const FAILED_STEPS: NullPrototype<Readonly<Record<StepId, string>>> = {
  __proto__: null,
  queued: "the queue",
  build: "the build",
  check: "the health check",
  switch: "the traffic switch",
  live: "going live",
};

/** The title of a cancelled deployment. */
export const CANCELLED_TITLE = "This deployment was cancelled";

/** "Failed at the health check": the step a failed deployment stopped at. */
export function failedAt(step: StepId): string {
  return `Failed at ${FAILED_STEPS[step]}`;
}

function stillServing(detail: DeploymentDetail): string {
  const environment = detail.environment.name;
  if (detail.serving === null)
    return `${environment} serves no deployment yet.`;
  return `${environment} still serves #${detail.serving.number}.`;
}

/** The query that opens the build log on a deployment's page. */
export const BUILD_LOG_QUERY = "log=build";

/**
 * Null unless the deployment failed or was cancelled. It says the step it
 * stopped at, the build's summary, and what the environment still serves.
 * A failed build adds a link that opens its log on the page at `pageHref`.
 */
export function failureBanner(
  detail: DeploymentDetail,
  pageHref: string,
): BannerContent | null {
  if (detail.phase === "cancelled") {
    return {
      tone: "warning",
      title: CANCELLED_TITLE,
      description: stillServing(detail),
    };
  }
  if (detail.phase !== "failed" || detail.failure === null) return null;
  const { step, summary, platform } = detail.failure;
  const retry = platform
    ? " AntelopeJS Cloud failed, not your code: deploy the same commit again."
    : "";
  const banner: BannerContent = {
    tone: "error",
    title: failedAt(step),
    description: `${summary === null ? "" : `${summary}. `}${stillServing(detail)}${retry}`,
  };
  if (detail.failure.buildId === null) return banner;
  return {
    ...banner,
    actions: [
      {
        label: "Build log",
        icon: "i-ph-terminal-window",
        to: `${pageHref}?${BUILD_LOG_QUERY}`,
      },
    ],
  };
}

function readyBanner(
  detail: DeploymentDetail,
  plan: Extract<RollbackPlan, { kind: "ready" }>,
  rollbackUrl: string,
): BannerContent {
  const services = plan.moves.map(({ serviceName }) => serviceName).join(", ");
  const name = nameOf(detail);
  const [goBack, revisions] =
    plan.moves.length === 1
      ? ["goes back", "revision"]
      : ["go back", "revisions"];
  return {
    tone: "info",
    icon: "i-ph-arrow-counter-clockwise",
    title: `Roll ${plan.environmentName} back to ${name}`,
    description: `Puts ${services} back on the ${revisions} ${name} shipped.`,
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
          description: `${services} ${goBack} to the ${revisions} of ${name}. The traffic of ${plan.environmentName} switches at once.`,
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
