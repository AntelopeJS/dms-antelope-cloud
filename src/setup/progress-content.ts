import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import {
  type DashboardBuild,
  DASHBOARD_DOCKERFILE,
} from "../dashboard/dockerfile";
import { SERVICE_LIMIT } from "../dashboard/service";
import type { AppAddress } from "../environments/address";
import { answerText } from "../connection/cloud";
import { environmentLabel } from "../environments/pipeline";
import { shortSha } from "../git/refs";
import {
  deployText,
  LINKED_SERVICES_NOT_DEPLOYED,
  ORIGIN_UNREACHABLE,
  REPOSITORY_UNREADABLE,
} from "./deploy";
import type { EnvironmentLack } from "./lacks";
import { lacksText, sourceText } from "./lacks-text";
import { type AppStorage, volumeRefusalText } from "./storage";
import {
  lackingOf,
  type SetupFacts,
  type SetupState,
  wasApplied,
} from "./steps";
import type { StoredFailure, StoredSetup } from "./store";
import { FILES_VOLUME } from "./volume";

/** What a plan gives the project it creates beside its environments. */
export interface PlannedParts {
  /** `null` for a project the plan links. */
  readonly address: AppAddress | null;
  /** `null` without a dashboard to build, or for a project the plan links. */
  readonly dashboard: DashboardBuild | null;
  /** `null` for a project the plan links. */
  readonly storage: AppStorage | null;
}

const STEP_ACTIONS: ReadonlyMap<string, string> = new Map([
  ["app", "creating the app"],
  ["storage", "giving the app its volume"],
  ["address", "opening the app to the internet"],
  ["dashboard", "creating the dashboard"],
  ["resources", "creating the databases"],
  ["connection", "connecting the app to its databases"],
  ["variables", "setting the variables"],
  ["deploy", "asking for its first build"],
]);

/** The ceiling of the workspace's plan a refused step met, in a sentence; `null` for another refusal. */
function ceilingText(step: string, code: string | null): string | null {
  if (code === SERVICE_LIMIT) {
    return "The plan of the workspace includes no more services in this environment: remove a service or change plans, then apply the plan again.";
  }
  return step === "storage" ? volumeRefusalText(code) : null;
}

/**
 * A step AntelopeJS Cloud did not accept, with the status and the error code
 * it answered, and the ceiling of the workspace's plan it named.
 * A first build refused while the databases it links to are not delivered
 * yet says so, and when to apply again, as does one origin did not answer for
 * and one git could not read the repository for.
 */
export function failureText({
  step,
  name,
  status,
  code,
}: StoredFailure): string {
  if (code === LINKED_SERVICES_NOT_DEPLOYED) {
    return `${environmentLabel(name)}: AntelopeJS Cloud is still putting its databases in place, so its first build could not start. Apply the plan again in a minute or two.`;
  }
  if (code === ORIGIN_UNREACHABLE) {
    return `${environmentLabel(name)}: origin did not answer, so its first build could not start. Apply the plan again once it answers.`;
  }
  if (code === REPOSITORY_UNREADABLE) {
    return `${environmentLabel(name)}: git could not read the repository this DMS publishes, so its first build could not start. Apply the plan again once git can read it.`;
  }
  const action = STEP_ACTIONS.get(step) ?? step;
  const ceiling = ceilingText(step, code);
  return [
    `${environmentLabel(name)}: ${action} failed, AntelopeJS Cloud answered ${answerText({ status, code })}.`,
    ...(ceiling === null ? [] : [ceiling]),
  ].join(" ");
}

/** An environment the apply could not read again, with what AntelopeJS Cloud answered. */
export function unconfirmedText({
  name,
  status,
  code,
}: {
  readonly name: string;
  readonly status: number | null;
  readonly code: string | null;
}): string {
  return `${environmentLabel(name)}: AntelopeJS Cloud could not confirm what it holds, it answered ${answerText({ status, code })}.`;
}

/**
 * The plan step of a plan that was applied and left something out: what the
 * last apply could not do, with the status and error code AntelopeJS Cloud
 * answered, and what the environments still lack.
 */
export function unfinishedStep(
  facts: SetupFacts,
  setup: StoredSetup | undefined,
  actions: BannerContent["actions"],
): BannerContent | null {
  if (!wasApplied(facts)) return null;
  const missing =
    facts.lacks.kind === "unread"
      ? "AntelopeJS Cloud did not answer, so what the environments hold is not confirmed."
      : lacksText(lackingOf(facts));
  return {
    tone: "warning",
    icon: "i-ph-warning",
    title: "Applied, but not everything is in place",
    description: [
      ...(setup?.failures ?? []).map(failureText),
      missing,
      "Apply the plan again once that is fixed: it creates only what is missing.",
    ]
      .filter(Boolean)
      .join(" "),
    actions,
  };
}

/**
 * The repository step of a connection AntelopeJS Cloud manages whose project
 * builds another repository than this DMS works on: the workspace's members
 * alone can change it, in the console.
 */
export function repositoryDiffersStep(
  linked: string | null,
  repository: string,
): BannerContent {
  return {
    tone: "warning",
    icon: "i-ph-git-branch",
    title: "This project builds another repository",
    description: `The project's repository in AntelopeJS Cloud is ${linked ?? "not set"}, and this DMS works on ${repository}. A member of the workspace can change it in the AntelopeJS Cloud console, under the project's repository. Then reload this page.`,
    actions: [],
  };
}

function appDetail(
  address: AppAddress | null,
  storage: AppStorage | null,
): string {
  const parts = [
    ...(address?.kind === "public" ? [`public on port ${address.port}`] : []),
    ...(storage?.kind === "local_disk"
      ? [`a volume at ${FILES_VOLUME.mountPath}`]
      : []),
  ];
  return parts.length === 0
    ? "Built from the repository."
    : `Built from the repository: ${parts.join(", with ")}.`;
}

/** The row of something an environment lacks, as the plan lists it. */
function lackItem(
  environment: string,
  lack: EnvironmentLack,
  { address, dashboard, storage }: PlannedParts,
): KeyValueListItem {
  const where = environmentLabel(environment);
  const row = (
    id: string,
    label: string,
    value: string,
    detail?: string,
  ): KeyValueListItem => ({
    id: `lack:${environment}:${id}`,
    label: `${where} · ${label}`,
    value,
    type: "status",
    tone: "warning",
    detail,
  });
  switch (lack.kind) {
    case "environment":
      return row("environment", "Environment", "Missing");
    case "app":
      return row("app", "App", "To create", appDetail(address, storage));
    case "app_address":
      return row("app-address", "App address", "To open");
    case "app_volume":
      return row("app-volume", "App volume", "To attach");
    case "dashboard":
      return row(
        "dashboard",
        "Dashboard",
        "To create",
        dashboard?.kind === "public"
          ? `Built by ${DASHBOARD_DOCKERFILE} on port ${dashboard.port}.`
          : undefined,
      );
    case "dashboard_address":
      return row("dashboard-address", "Dashboard address", "To open");
    case "resource":
      return row(
        `resource:${lack.module}`,
        lack.label,
        "To create",
        `Serves ${lack.module}.`,
      );
    case "variable":
      return {
        id: `lack:${environment}:variable:${lack.serviceName}:${lack.key}`,
        label: `${where} · ${lack.serviceName} · ${lack.key}`,
        value: sourceText(lack.source),
      };
  }
}

/** What each environment the plan fills lacks, one row each. */
export function lackItems(
  state: SetupState,
  planned: PlannedParts,
): KeyValueListItem[] {
  const { lacks } = state.facts;
  if (lacks.kind !== "read") return [];
  return lacks.environments.flatMap(({ name, lacks: found }) =>
    found.map((lack) => lackItem(name, lack, planned)),
  );
}

/** What the apply asks AntelopeJS Cloud to build once the services of each environment exist. */
export function deployItems({ facts }: SetupState): KeyValueListItem[] {
  const { lacks } = facts;
  if (lacks.kind !== "read") return [];
  return lacks.deploys.map((deploy) => ({
    id: `deploy:${deploy.environment}`,
    label: `${environmentLabel(deploy.environment)} · Deploy`,
    value: deployText(deploy),
    detail: `AntelopeJS Cloud builds ${shortSha(deploy.commit)} of ${deploy.branch}: a push builds only a branch that moves, and a publish with nothing new is refused.`,
  }));
}
