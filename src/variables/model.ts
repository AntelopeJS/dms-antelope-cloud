import type { EnvironmentVariable } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { DASHBOARD_KEYS } from "../dashboard/variables";

const KEY = "[A-Za-z_][A-Za-z0-9_]*";

export const variableKeySchema = z.string().regex(new RegExp(`^${KEY}$`));

interface CloudService {
  readonly id: string;
  readonly name: string;
}

export interface CloudEnvironment {
  readonly id: string;
  readonly name: string;
  readonly services: readonly CloudService[];
}

/** Which services of an environment run the project's API, and which its dashboard. */
interface EnvironmentRoles {
  /** The app services, in order: those that are neither a database nor the dashboard. */
  readonly apps: readonly string[];
  /** The dashboard, `null` when the environment runs none. */
  readonly dashboard: string | null;
}

export interface EnvironmentVariables {
  readonly environment: CloudEnvironment;
  readonly variables: readonly EnvironmentVariable[];
  /**
   * What its services are. Left out, or without a dashboard, a variable is
   * missing when no service of the environment holds it.
   */
  readonly roles?: EnvironmentRoles;
  /** The `envOverrides` keys no service of the environment reads, so none is missing. */
  readonly unneeded?: ReadonlySet<string>;
}

export type RowRef =
  | {
      readonly kind: "service";
      readonly serviceId: string;
      readonly key: string;
    }
  | {
      readonly kind: "environment";
      readonly environmentId: string;
      readonly key: string;
    }
  | {
      /** A variable one service lacks, which only that service is to hold. */
      readonly kind: "missing";
      readonly serviceId: string;
      readonly key: string;
    };

const REF_PATTERN = new RegExp(`^([sem])\\.(.+)\\.(${KEY})$`);

const REF_PREFIXES = { service: "s", environment: "e", missing: "m" } as const;

const refSchema = z.string().transform((ref, context): RowRef => {
  const match = REF_PATTERN.exec(ref);
  if (!match) {
    context.addIssue({ code: z.ZodIssueCode.custom });
    return z.NEVER;
  }
  const [, prefix, owner, key] = match;
  if (prefix === REF_PREFIXES.service) {
    return { kind: "service", serviceId: owner, key };
  }
  return prefix === REF_PREFIXES.missing
    ? { kind: "missing", serviceId: owner, key }
    : { kind: "environment", environmentId: owner, key };
});

/** Reads a row id the browser sent, `undefined` when it is not one. */
export function parseRef(ref: string): RowRef | undefined {
  return refSchema.safeParse(ref).data;
}

/**
 * The row id of a ref: `s.<serviceId>.<key>` for a variable a service holds,
 * `e.<environmentId>.<key>` for one no service of the environment holds, and
 * `m.<serviceId>.<key>` for one that service lacks.
 */
export function formatRef(ref: RowRef): string {
  const owner = ref.kind === "environment" ? ref.environmentId : ref.serviceId;
  return `${REF_PREFIXES[ref.kind]}.${owner}.${ref.key}`;
}

interface RowBase {
  readonly ref: string;
  readonly environmentId: string;
  readonly environmentName: string;
  readonly key: string;
  readonly feeds: readonly string[];
}

interface HeldRow extends RowBase {
  readonly serviceId: string;
  readonly serviceName: string;
}

/**
 * A row of the Variables table. `wired` follows a value another service
 * publishes; `secret` and `plain` were set by hand, `overridden` when another
 * service of the environment holds the same key wired from a resource;
 * `missing` is an `envOverrides` key no service of the environment holds. In
 * an environment that runs a dashboard it is told per service: a key the
 * app lacks, whatever the dashboard holds, or one of the variables a
 * dashboard reads that the dashboard lacks; the row then names the service.
 * A secret row has no value: AntelopeJS Cloud never sends one back. `feeds`
 * are the config paths `envOverrides` maps the key to, none on the
 * dashboard, which reads its variables from its environment.
 */
export type VariableRow =
  | (HeldRow & {
      readonly state: "wired";
      readonly publisherName: string;
      readonly publishedKey: string;
    })
  | (HeldRow & {
      readonly state: "secret";
      readonly value?: never;
      readonly overridden: boolean;
    })
  | (HeldRow & {
      readonly state: "plain";
      readonly value: string;
      readonly overridden: boolean;
    })
  | (RowBase & {
      readonly state: "missing";
      /** The one service that is to hold it, when the row is told per service. */
      readonly serviceId?: string;
      readonly serviceName?: string;
    });

export type RowState = VariableRow["state"];

export type RowMap = { [S in RowState]: Extract<VariableRow, { state: S }> };

const STATE_ORDER: Record<RowState, number> = {
  wired: 0,
  plain: 1,
  secret: 1,
  missing: 2,
};

function nameOf(environment: CloudEnvironment, serviceId: string): string {
  return (
    environment.services.find(({ id }) => id === serviceId)?.name ?? serviceId
  );
}

function heldRow(
  environment: CloudEnvironment,
  variable: EnvironmentVariable,
  feeds: readonly string[],
  overridden: boolean,
): VariableRow {
  const { serviceId, key, origin } = variable;
  const held: HeldRow = {
    ref: formatRef({ kind: "service", serviceId, key }),
    environmentId: environment.id,
    environmentName: environment.name,
    serviceId,
    serviceName: nameOf(environment, serviceId),
    key,
    feeds,
  };
  if (origin.type === "resource") {
    return {
      ...held,
      state: "wired",
      publisherName: nameOf(environment, origin.serviceId),
      publishedKey: origin.publishedKey,
    };
  }
  if (variable.secret || variable.value === null) {
    return { ...held, state: "secret", overridden };
  }
  return { ...held, state: "plain", value: variable.value, overridden };
}

function serviceNameOf(row: VariableRow): string {
  return row.serviceName ?? "";
}

function rowOrder(left: VariableRow, right: VariableRow): number {
  return (
    STATE_ORDER[left.state] - STATE_ORDER[right.state] ||
    left.key.localeCompare(right.key) ||
    serviceNameOf(left).localeCompare(serviceNameOf(right))
  );
}

type MissingRow = Extract<VariableRow, { state: "missing" }>;

/** A variable one service lacks. */
function missingOn(
  environment: CloudEnvironment,
  serviceId: string,
  key: string,
  feeds: readonly string[],
): MissingRow {
  return {
    ref: formatRef({ kind: "missing", serviceId, key }),
    state: "missing",
    environmentId: environment.id,
    environmentName: environment.name,
    serviceId,
    serviceName: nameOf(environment, serviceId),
    key,
    feeds,
  };
}

/** The `envOverrides` keys none of `holders` holds, as rows. */
function missingOverrides(
  { environment, variables, unneeded }: EnvironmentVariables,
  feeds: ReadonlyMap<string, readonly string[]>,
  holders: readonly string[] | undefined,
): MissingRow[] {
  const heldKeys = new Set(
    variables
      .filter(
        ({ serviceId }) => holders === undefined || holders.includes(serviceId),
      )
      .map(({ key }) => key),
  );
  const [only] = holders?.length === 1 ? holders : [];
  return [...feeds]
    .filter(
      ([key]) =>
        !heldKeys.has(key) &&
        !unneeded?.has(key) &&
        variableKeySchema.safeParse(key).success,
    )
    .map(([key, paths]): MissingRow =>
      only === undefined
        ? {
            ref: formatRef({
              kind: "environment",
              environmentId: environment.id,
              key,
            }),
            state: "missing",
            environmentId: environment.id,
            environmentName: environment.name,
            key,
            feeds: paths,
          }
        : missingOn(environment, only, key, paths),
    );
}

/** The variables a dashboard reads that this one lacks, as rows. */
function missingOnDashboard(
  { environment, variables }: EnvironmentVariables,
  dashboard: string,
): MissingRow[] {
  const held = new Set(
    variables
      .filter(({ serviceId }) => serviceId === dashboard)
      .map(({ key }) => key),
  );
  return DASHBOARD_KEYS.filter((key) => !held.has(key)).map((key) =>
    missingOn(environment, dashboard, key, []),
  );
}

/**
 * The missing rows of an environment. Without a dashboard, an `envOverrides`
 * key is missing when no service holds it. With one, it is missing when no
 * app service holds it, on the app when there is one alone, and the
 * dashboard misses each variable a dashboard reads that it does not hold.
 */
function missingRows(
  listed: EnvironmentVariables,
  feeds: ReadonlyMap<string, readonly string[]>,
): MissingRow[] {
  const dashboard = listed.roles?.dashboard ?? null;
  if (dashboard === null) return missingOverrides(listed, feeds, undefined);
  return [
    ...missingOverrides(listed, feeds, listed.roles?.apps ?? []),
    ...missingOnDashboard(listed, dashboard),
  ];
}

function environmentRows(
  listed: EnvironmentVariables,
  feeds: ReadonlyMap<string, readonly string[]>,
): VariableRow[] {
  const { environment, variables } = listed;
  const dashboard = listed.roles?.dashboard ?? null;
  const wired = variables.filter(({ origin }) => origin.type === "resource");
  const held = variables.map((variable) =>
    heldRow(
      environment,
      variable,
      variable.serviceId === dashboard ? [] : (feeds.get(variable.key) ?? []),
      wired.some(
        ({ key, serviceId }) =>
          key === variable.key && serviceId !== variable.serviceId,
      ),
    ),
  );
  return [...held, ...missingRows(listed, feeds)].sort(rowOrder);
}

/**
 * The rows of the Variables table: each environment's in the project's
 * order, wired rows first, then those set by hand, then the `envOverrides`
 * keys no service holds.
 *
 * @param feeds The config paths `envOverrides` maps each key to
 */
export function deriveRows(
  environments: readonly EnvironmentVariables[],
  feeds: ReadonlyMap<string, readonly string[]>,
): VariableRow[] {
  return environments.flatMap((environment) =>
    environmentRows(environment, feeds),
  );
}
