import type { NullPrototype } from "../null-prototype";
import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import type { BlockLinkAction } from "@antelopejs/interface-dms/base/display";
import type { Tone } from "@antelopejs/interface-dms/base/types/tone";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { revokedNotice } from "../connection/revoked";
import { missingProjectText } from "../connection/missing";
import { modulePageSlug } from "../pages/slugs";
import type { RowMap, RowState, VariableRow } from "./model";
import type { HardcodedSecret } from "./project-config";
import type { EnvironmentDecided, VariablesRead } from "./read";

export const VARIABLES_ROUTES = {
  status: "/status",
  hardcoded: "/hardcoded",
  environments: "/environments",
  list: "/list",
  addDialog: "/add-dialog",
  add: "/variables",
  valueDialog: "/variables/:ref/value-dialog",
  value: "/variables/:ref/value",
  removeDialog: "/variables/:ref/remove-dialog",
  remove: "/variables/:ref/remove",
  decidedDialog: "/decided-dialog",
  decided: "/decided",
} as const;

export type VariablesRoute =
  (typeof VARIABLES_ROUTES)[keyof typeof VARIABLES_ROUTES];

export function variablesRoute(route: VariablesRoute): string {
  return pageRoutePath(modulePageSlug("variables"), route);
}

/**
 * The URL of a row's route, for the row `ref` names, or for the row a table
 * action runs on when `ref` is left out.
 */
export function rowRoute(route: VariablesRoute, ref = "{{row.ref}}"): string {
  return variablesRoute(route).replace(":ref", ref);
}

export interface TableRow {
  readonly ref: string;
  readonly state: RowState;
  readonly environmentName: string;
  readonly key: string;
  /** Where the variable is set: "production · web", "production · not set", or "production · dashboard · not set". */
  readonly location: string;
  readonly value: string;
  readonly valueTone?: Tone;
  readonly source: string;
  readonly sourceTone: Tone;
  readonly sourceDetail?: string;
  readonly feeds: string;
}

export interface TableAnswer {
  readonly results: TableRow[];
  readonly total: number;
}

interface Source {
  readonly source: string;
  readonly sourceTone: Tone;
  readonly sourceDetail?: string;
}

interface StateDisplay<Row extends VariableRow> {
  location(row: Row): string;
  value(row: Row): string;
  readonly valueTone?: Tone;
  source(row: Row, rows: readonly VariableRow[]): Source;
}

const PROVIDED: Source = { source: "Provided by you", sourceTone: "neutral" };

function followed(row: RowMap["wired"]): string {
  return `${row.publisherName} · ${row.publishedKey}`;
}

function manualSource(
  row: RowMap["secret"] | RowMap["plain"],
  rows: readonly VariableRow[],
): Source {
  if (!row.overridden) return PROVIDED;
  const wiring = rows
    .filter(
      (other): other is RowMap["wired"] =>
        other.state === "wired" &&
        other.environmentId === row.environmentId &&
        other.key === row.key,
    )
    .map((other) => `${other.serviceName} follows ${followed(other)}`);
  return {
    source: "Overridden",
    sourceTone: "warning",
    sourceDetail: wiring.join(", "),
  };
}

const held = (row: RowMap["wired" | "secret" | "plain"]): string =>
  `${row.environmentName} · ${row.serviceName}`;

type StateTable = { [S in RowState]: StateDisplay<RowMap[S]> };

const STATES: NullPrototype<StateTable> = {
  __proto__: null,
  wired: {
    location: held,
    value: (row) => `Follows ${followed(row)}`,
    valueTone: "info",
    source: () => ({ source: "From resources", sourceTone: "info" }),
  },
  plain: {
    location: held,
    value: (row) => row.value,
    source: manualSource,
  },
  secret: {
    location: held,
    value: () => "Secret · write-only",
    valueTone: "neutral",
    source: manualSource,
  },
  missing: {
    location: (row) =>
      row.serviceName === undefined
        ? `${row.environmentName} · not set`
        : `${row.environmentName} · ${row.serviceName} · not set`,
    value: () => "No value",
    valueTone: "error",
    source: () => ({ source: "Missing", sourceTone: "error" }),
  },
};

function cellsOf<S extends RowState>(
  state: S,
  row: RowMap[S],
  rows: readonly VariableRow[],
): TableRow {
  const display: StateTable[S] = STATES[state];
  return {
    ref: row.ref,
    state,
    environmentName: row.environmentName,
    key: row.key,
    location: display.location(row),
    value: display.value(row),
    valueTone: display.valueTone,
    ...display.source(row, rows),
    feeds: row.feeds.join(", "),
  };
}

export interface ListQuery {
  readonly search?: string;
  /** `filter_environmentName`, as `<mode>:<name>`. */
  readonly environment?: string;
}

function environmentNamed(filter: string): string {
  return filter.slice(filter.indexOf(":") + 1);
}

/**
 * The rows the table lists for the query, in the order of the rows: none
 * while the page cannot read the project, its status banner says why.
 */
export function tableAnswer(
  read: VariablesRead,
  query: ListQuery,
): TableAnswer {
  if (read.kind !== "ok") return { results: [], total: 0 };
  const environment = query.environment
    ? environmentNamed(query.environment)
    : undefined;
  const search = query.search?.trim().toLowerCase() ?? "";
  const results = read.rows
    .filter(
      (row) =>
        (environment === undefined || row.environmentName === environment) &&
        row.key.toLowerCase().includes(search),
    )
    .map((row) => cellsOf(row.state, row, read.rows));
  return { results, total: results.length };
}

const CONNECTION_LINK: BlockLinkAction = {
  label: "Open Connection",
  icon: "i-ph-plugs-connected",
  to: modulePageSlug("connection"),
};

type Unread = Exclude<VariablesRead, { kind: "ok" }>;

const UNAVAILABLE: Record<Exclude<Unread["kind"], "revoked">, BannerContent> = {
  disconnected: {
    tone: "primary",
    title: "Not connected to AntelopeJS Cloud",
    description:
      "Connect this DMS to the project it publishes to read and set the variables of its environments.",
    actions: [CONNECTION_LINK],
  },
  no_project: {
    tone: "info",
    title: "Choose the project this DMS publishes",
    description: "The variables are those of its environments.",
    actions: [CONNECTION_LINK],
  },
  missing: {
    tone: "warning",
    title: "AntelopeJS Cloud has no such project any more",
    get description() {
      return missingProjectText("Choose the project this DMS publishes again.");
    },
    actions: [CONNECTION_LINK],
  },
  forbidden: {
    tone: "warning",
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not cover the variables of this project.",
    actions: [CONNECTION_LINK],
  },
  unreachable: {
    tone: "error",
    title: "AntelopeJS Cloud did not answer",
    description: "The variables show again once it answers.",
  },
};

/**
 * Why the page cannot read the project. A person whose sign-in was revoked is
 * sent to the Connection page to sign in again; a refused token of a
 * development environment gets no such link.
 */
function unavailableBanner(read: Unread): BannerContent {
  if (read.kind !== "revoked") return UNAVAILABLE[read.kind];
  return {
    tone: "warning",
    ...revokedNotice(read, {
      description: "Sign in again to read and set the variables.",
      actions: [{ ...CONNECTION_LINK, label: "Sign in again" }],
    }),
  };
}

/** Names items as a sentence does: "a", "a and b", "a, b and c". */
export function names(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function missingBanner(rows: readonly VariableRow[]): BannerContent | null {
  const missing = rows.filter(({ state }) => state === "missing");
  const [first] = missing;
  if (!first) return null;
  const environments = names([
    ...new Set(missing.map(({ environmentName }) => environmentName)),
  ]);
  const description = missing.every(({ feeds }) => feeds.length > 0)
    ? "envOverrides feeds a config path from it, and no service of the environment holds it. Set a value on its row."
    : "A service of the environment needs it and does not hold it. Set a value on its row.";
  if (missing.length > 1) {
    return {
      tone: "error",
      title: `${missing.length} variables have no value on ${environments}`,
      description,
    };
  }
  const ref = encodeURIComponent(first.ref);
  return {
    tone: "error",
    title: `${first.key} has no value on ${environments}`,
    description,
    actions: [
      {
        label: "Set value",
        icon: "i-ph-lock-key",
        target: {
          type: "api",
          url: rowRoute(VARIABLES_ROUTES.value, ref),
          method: "POST",
          successMessage: "Value saved",
        },
        confirm: { from: rowRoute(VARIABLES_ROUTES.valueDialog, ref) },
      },
    ],
  };
}

function decidedUrl(route: VariablesRoute, environmentId: string): string {
  return `${variablesRoute(route)}?environment=${encodeURIComponent(environmentId)}`;
}

type BannerAction = NonNullable<BannerContent["actions"]>[number];

/**
 * The action that sets what AntelopeJS Cloud can decide on an environment,
 * after a dialog lists it. When the plan generates the setup token, the
 * answer's `setupToken` is copied to the clipboard: the token is shown
 * nowhere else, and no other plan touches the clipboard.
 */
function decidedAction({
  environmentId,
  environmentName,
  plan,
}: EnvironmentDecided): BannerAction {
  const count = plan.sets.length;
  const hasToken = plan.sets.some(
    ({ content }) => content.kind === "setup_token",
  );
  const url = decidedUrl(VARIABLES_ROUTES.decided, environmentId);
  return {
    label: `Set ${count} ${count === 1 ? "value" : "values"} on ${environmentName}`,
    icon: "i-ph-magic-wand",
    color: "neutral",
    target: hasToken
      ? {
          type: "api",
          url,
          method: "POST",
          copy: "setupToken",
          successMessage:
            "Values set. The setup token is in your clipboard: it is not shown again.",
        }
      : { type: "api", url, method: "POST", successMessage: "Values set" },
    confirm: {
      from: decidedUrl(VARIABLES_ROUTES.decidedDialog, environmentId),
    },
  };
}

/** One action per environment AntelopeJS Cloud can decide values for. */
function decidedActions(
  decided: readonly EnvironmentDecided[],
): BannerAction[] {
  return decided.filter(({ plan }) => plan.sets.length > 0).map(decidedAction);
}

/**
 * Why the page shows nothing, or which variables have no value, with an
 * action for each environment AntelopeJS Cloud can decide some of; `null`
 * when all is set.
 */
export function statusBanner(read: VariablesRead): BannerContent | null {
  if (read.kind !== "ok") return unavailableBanner(read);
  const decided = decidedActions(read.decided);
  const missing = missingBanner(read.rows);
  if (missing) {
    return { ...missing, actions: [...(missing.actions ?? []), ...decided] };
  }
  if (decided.length === 0) return null;
  return {
    tone: "info",
    icon: "i-ph-magic-wand",
    title: "AntelopeJS Cloud can set values this project still lacks",
    description:
      "A dialog lists them before anything is set. No value a service holds is replaced.",
    actions: decided,
  };
}

/**
 * The secrets the config file sets for every environment, and the
 * `envOverrides` lines that hand them to this page; `null` when there is
 * none. It names paths, never a value.
 */
export function hardcodedBanner(
  secrets: readonly HardcodedSecret[],
): BannerContent | null {
  if (secrets.length === 0) return null;
  const count = secrets.length;
  const lines = secrets
    .map(({ path, variable }) => `${variable}: "${path}",`)
    .join(" ");
  return {
    tone: "warning",
    icon: "i-ph-warning-diamond",
    title: `${count} ${count === 1 ? "secret" : "secrets"} hardcoded in antelope.config.ts`,
    description: `${names(secrets.map(({ path }) => path))} ${count === 1 ? "has" : "have"} a value in the file and no envOverrides entry, so each environment signs with the same value. Add an envOverrides entry so AntelopeJS Cloud takes the value from this page: ${lines}`,
  };
}

export function environmentsBanner(read: VariablesRead): BannerContent | null {
  if (read.kind !== "ok" || read.environments.length === 0) return null;
  const page = modulePageSlug("variables");
  const links = read.environments.map(({ id, name }): BlockLinkAction => {
    const missing = read.rows.filter(
      (row) => row.state === "missing" && row.environmentId === id,
    ).length;
    return {
      label: missing > 0 ? `${name} · ${missing} missing` : name,
      to: `${page}?environment=${encodeURIComponent(name)}`,
      variant: "outline",
      color: missing > 0 ? "error" : "neutral",
    };
  });
  return {
    tone: "info",
    size: "sm",
    icon: "i-ph-stack",
    title: "Environments",
    actions: [
      ...links,
      {
        label: "All environments",
        to: page,
        variant: "outline",
        color: "neutral",
      },
    ],
  };
}
