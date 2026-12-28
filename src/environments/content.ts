import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import type { BlockLinkAction } from "@antelopejs/interface-dms/base/display";
import type { GuardFallback } from "@antelopejs/interface-dms/base/guard";
import type { CellSubline } from "@antelopejs/interface-dms/base/table-view";
import type { ComposedText } from "@antelopejs/interface-dms/base/types/composed-text";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import type { Tone } from "@antelopejs/interface-dms/base/types/tone";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import type { CloudRead } from "../connection/cloud";
import { revokedNotice } from "../connection/revoked";
import { missingProjectText } from "../connection/missing";
import type { ConnectionView } from "../connection/view";
import type { Dashboards } from "../dashboard/actions";
import { modulePageSlug } from "../pages/slugs";
import {
  environmentLabel,
  failedTarget,
  isOutdated,
  pipelineOf,
  promotionTarget,
  shortCommit,
} from "./pipeline";

/** The routes of the Environments page, relative to it. */
export const ENVIRONMENTS_ROUTES = {
  state: "/state",
  banner: "/banner",
  rows: "/rows",
  promoteDialog: "/promote-dialog",
  newDialog: "/new-dialog",
  promote: "/promote",
  create: "/create",
  delete: "/delete",
  addressDialog: "/address-dialog",
  address: "/address",
  dashboardDialog: "/dashboard-dialog",
  dashboard: "/dashboard",
} as const;

/** A route of the Environments page. */
export type EnvironmentsRoute =
  (typeof ENVIRONMENTS_ROUTES)[keyof typeof ENVIRONMENTS_ROUTES];

/** The URL of an Environments page route, as a block or a button names it. */
export function environmentsRoute(route: EnvironmentsRoute): string {
  return pageRoutePath(modulePageSlug("environments"), route);
}

/** The environments of a project as a page reads them, `undefined` without a project. */
export type EnvironmentsRead = CloudRead<EnvironmentDetail[]> | undefined;

/** What a page's `Guard` reads: whether the workspace has a project to show. */
export interface ReadyAnswer {
  ready: boolean;
  /** Laid over the guard's fallback: why there is nothing to show. */
  emptyState?: GuardFallback;
}

/** Whether a page about the project has one to show, and why not. */
export function projectReadiness(view: ConnectionView): ReadyAnswer {
  if (view.state !== "connected") return { ready: false };
  if (view.projectId !== null) return { ready: true };
  return {
    ready: false,
    emptyState: {
      title: "No project chosen",
      description:
        "Choose the AntelopeJS Cloud project this DMS publishes, or create one.",
    },
  };
}

const OPEN_CONNECTION: BlockLinkAction[] = [
  { label: "Open Connection", to: modulePageSlug("connection") },
];

const UNAVAILABLE = {
  missing: {
    title: "AntelopeJS Cloud has no such project any more",
    get description() {
      return missingProjectText("Choose the project this DMS publishes again.");
    },
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not cover the environments of this project.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
  },
} as const;

/**
 * Why the environments cannot be read, and the link to the Connection page,
 * which a refused token of a development environment does not get: nobody
 * signs in there.
 */
function unavailable(
  environments: Exclude<CloudRead<unknown>, { kind: "ok" }>,
): Pick<BannerContent, "actions"> & { title: string; description: string } {
  if (environments.kind !== "revoked") {
    return { ...UNAVAILABLE[environments.kind], actions: OPEN_CONNECTION };
  }
  return revokedNotice(environments, {
    description: "Sign in again on the Connection page.",
    actions: OPEN_CONNECTION,
  });
}

/** Why the environments cannot be read, `null` when they can. */
export function environmentsBanner(
  environments: EnvironmentsRead,
): BannerContent | null {
  if (environments === undefined || environments.kind === "ok") return null;
  return { tone: "warning", ...unavailable(environments) };
}

const STATES = {
  live: { label: "Live", tone: "success" },
  build: { label: "Building", tone: "info" },
  waiting: { label: "Waiting", tone: "neutral" },
  sleep: { label: "Sleeping", tone: "neutral" },
  failed: { label: "Failed", tone: "error" },
  unknown: { label: "Unknown", tone: "warning" },
} as const satisfies Record<
  EnvironmentDetail["state"],
  { label: string; tone: Tone }
>;

/** How pages name an environment's state, and the tone they draw it in. */
export function environmentState(environment: EnvironmentDetail): {
  label: string;
  tone: Tone;
} {
  return STATES[environment.state];
}

/** An environment as a row of the Environments page's table. */
export interface EnvironmentRow {
  _id: string;
  /** Its stage's place in the pipeline ("01"), empty outside it. */
  order: string;
  /** Its name as AntelopeJS Cloud stores it, which the delete dialog asks to type. */
  name: string;
  label: string;
  branch: string;
  /** Where its app answers; `null` when the internet does not reach it. */
  address: string | null;
  /** Where its dashboard answers; `null` when it runs none, or one without an address. */
  dashboard: string | null;
  /** Whether the project has a dashboard to build and the environment runs none. */
  canAddDashboard: boolean;
  /** The deployment it serves, as "#12 · 3f9c2e1"; `null` before the first one. */
  serving: string | null;
  /** The commit it serves, which a promotion of the row names; `null` for none. */
  servedCommit: string | null;
  servingSince: ComposedText | null;
  state: string;
  stateTone: Tone;
  /** The deployment that failed while it kept serving another one. */
  stateDetail: CellSubline | null;
  /** The environment a promotion of it goes to. */
  promotesTo: string | null;
  isProtected: boolean;
}

/** What the table's route answers: every row, on one page. */
export interface EnvironmentList {
  results: EnvironmentRow[];
  total: number;
}

const ORDER_DIGITS = 2;

/** A stage's place in the pipeline as pages show it: "01" for the first. */
export function stageOrder(index: number): string {
  return String(index + 1).padStart(ORDER_DIGITS, "0");
}

/** A deployment as pages name it: its number, and its commit when it has one. */
export function deploymentName(deployment: EnvironmentDeployment): string {
  return deployment.commit
    ? `#${deployment.number} · ${shortCommit(deployment.commit)}`
    : `#${deployment.number}`;
}

/** When a deployment went live, written in the reader's language. */
export function deployedSince(deployment: EnvironmentDeployment): ComposedText {
  return {
    key: "dms_antelope_cloud.environments.deployed",
    params: { when: { type: "relative", value: deployment.createdAt } },
  };
}

/** The line under a state: the deployment that failed, and what keeps the traffic. */
export function failureLine(
  environment: EnvironmentDetail,
): CellSubline | null {
  const failed = failedTarget(environment);
  if (!failed) return null;
  const kept = environment.serving
    ? ` · #${environment.serving.number} keeps the traffic`
    : "";
  return { text: `#${failed.number} failed${kept}`, tone: "error" };
}

/** The dashboards of a project nobody read: no address beyond what AntelopeJS Cloud lists, none to add. */
const NO_DASHBOARDS: Dashboards = {
  addresses: new Map(),
  hasDockerfile: false,
};

/**
 * Where an environment answers, as its row shows it. AntelopeJS Cloud lists
 * one address for an environment, its first open service's. Without a
 * dashboard that is an app's, and the row shows it. With one, the row shows
 * the app's own address, none when only the dashboard is open, and the
 * dashboard's in its column. An environment whose services were not read
 * shows the address AntelopeJS Cloud lists.
 */
function rowAddresses(
  environment: EnvironmentDetail,
  { addresses, hasDockerfile }: Dashboards,
): Pick<EnvironmentRow, "address" | "dashboard" | "canAddDashboard"> {
  const known = addresses.get(environment.id);
  if (!known) {
    return {
      address: environment.url,
      dashboard: null,
      canAddDashboard: false,
    };
  }
  const address =
    known.hasDashboard && known.hasOneApp ? known.app : environment.url;
  return {
    address: address === known.dashboard ? null : address,
    dashboard: known.dashboard,
    canAddDashboard: hasDockerfile && !known.hasDashboard,
  };
}

function row(
  environment: EnvironmentDetail,
  order: string,
  { environments, dashboards }: Listed,
): EnvironmentRow {
  const { id, name, branch, serving, isProtected } = environment;
  const next = promotionTarget(environments, id);
  const state = environmentState(environment);
  return {
    _id: id,
    order,
    name,
    label: environmentLabel(name),
    branch: branch ?? "No branch",
    ...rowAddresses(environment, dashboards),
    serving: serving ? deploymentName(serving) : null,
    servedCommit: serving?.commit ?? null,
    servingSince: serving ? deployedSince(serving) : null,
    state: state.label,
    stateTone: state.tone,
    stateDetail: failureLine(environment),
    promotesTo: next ? environmentLabel(next.name) : null,
    isProtected,
  };
}

/** What the rows are drawn from: the environments, and their dashboards. */
interface Listed {
  readonly environments: readonly EnvironmentDetail[];
  readonly dashboards: Dashboards;
}

/**
 * The rows of the Environments page: the pipeline's stages in order, then
 * the other durable environments.
 *
 * @param dashboards Where the app and the dashboard of each environment
 * answer; left out, each row shows the address AntelopeJS Cloud lists
 */
export function environmentRows(
  environments: readonly EnvironmentDetail[],
  dashboards: Dashboards = NO_DASHBOARDS,
): EnvironmentRow[] {
  const { stages, others } = pipelineOf(environments);
  const listed: Listed = { environments, dashboards };
  return [
    ...stages.map((environment, index) =>
      row(environment, stageOrder(index), listed),
    ),
    ...others.map((environment) => row(environment, "", listed)),
  ];
}

function unavailableDialog(
  environments: Exclude<EnvironmentsRead, { kind: "ok" }>,
): ConfirmDialogSerialized {
  if (environments === undefined) {
    return serializeConfirmDialog({
      title: "No AntelopeJS Cloud project",
      description: "Choose the project this DMS publishes first.",
      blocked: true,
    });
  }
  const { title, description } = unavailable(environments);
  return serializeConfirmDialog({ title, description, blocked: true });
}

function promotionDialog(
  environments: readonly EnvironmentDetail[],
  environmentId: string,
  shownCommit: string | undefined,
): ConfirmDialogSerialized {
  const from = environments.find(({ id }) => id === environmentId);
  if (!from) {
    return serializeConfirmDialog({
      title: "AntelopeJS Cloud has no such environment",
      description: "It may have been deleted meanwhile.",
      blocked: true,
    });
  }
  const fromLabel = environmentLabel(from.name);
  const to = promotionTarget(environments, from.id);
  if (!to) {
    return serializeConfirmDialog({
      title: `${fromLabel} is the last stage`,
      description: "Nothing comes after it in the pipeline.",
      blocked: true,
    });
  }
  const toLabel = environmentLabel(to.name);
  if (isOutdated(from, shownCommit)) {
    return serializeConfirmDialog({
      title: `${fromLabel} serves another version now`,
      description:
        "It changed since this list was read. Check the version it serves, then promote it.",
      blocked: true,
    });
  }
  if (!from.serving?.commit) {
    return serializeConfirmDialog({
      title: "Nothing to promote",
      description: `${fromLabel} serves no version built from a commit yet.`,
      blocked: true,
    });
  }
  const version = deploymentName(from.serving);
  return serializeConfirmDialog({
    title: `Promote #${from.serving.number} to ${toLabel}?`,
    description: `${toLabel} builds and serves what ${fromLabel} serves today: ${version}. The version ${toLabel} serves keeps the traffic until the new one passes its health check.`,
    icon: "i-ph-arrow-fat-lines-up",
    confirmLabel: `Promote to ${toLabel}`,
  });
}

/**
 * The dialog the Promote button of an environment opens.
 *
 * @param shownCommit The commit the environment's row shows it serving, empty
 * for none
 */
export function promoteDialog(
  environments: EnvironmentsRead,
  environmentId: string,
  shownCommit?: string,
): ConfirmDialogSerialized {
  if (environments?.kind !== "ok") return unavailableDialog(environments);
  return promotionDialog(environments.value, environmentId, shownCommit);
}

/** The dialog the New environment button opens: its name, branch and services. */
export function newEnvironmentDialog(
  environments: EnvironmentsRead,
): ConfirmDialogSerialized {
  if (environments?.kind !== "ok") return unavailableDialog(environments);
  const { stages, others } = pipelineOf(environments.value);
  const durable = [...stages, ...others];
  const production = durable.find(({ name }) => name === "production");
  return serializeConfirmDialog({
    title: "New environment",
    description:
      "An environment is a branch that AntelopeJS Cloud builds and serves, with its own resources.",
    icon: "i-ph-stack",
    confirmLabel: "Create environment",
    fields: [
      {
        id: "name",
        label: "Name",
        required: true,
        type: new DefaultDataTypes.StringType({ placeholder: "staging" }),
      },
      {
        id: "branch",
        label: "Branch",
        hint: "The branch AntelopeJS Cloud builds. Empty, it is env/ followed by the name.",
        type: new DefaultDataTypes.StringType({ placeholder: "env/staging" }),
      },
      {
        id: "cloneFrom",
        label: "Copy services from",
        type: new DefaultDataTypes.SelectType({
          deselectable: true,
          items: durable.map(({ id, name }) => ({
            label: environmentLabel(name),
            value: id,
          })),
        }),
        defaultValue: production?.id ?? null,
      },
    ],
  });
}
