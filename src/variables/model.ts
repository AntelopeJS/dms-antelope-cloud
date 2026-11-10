import type { EnvironmentVariable } from "@antelopejs/cloud-sdk";
import { z } from "zod";

const KEY = "[A-Za-z_][A-Za-z0-9_]*";

/** A variable name as `envOverrides` and Antelope Cloud accept it. */
export const variableKeySchema = z.string().regex(new RegExp(`^${KEY}$`));

/** A service of an environment, as the Variables page names it. */
export interface CloudService {
  readonly id: string;
  readonly name: string;
}

/** An environment of the connected project and its services. */
export interface CloudEnvironment {
  readonly id: string;
  readonly name: string;
  readonly services: readonly CloudService[];
}

/** An environment and the variables Antelope Cloud lists for it. */
export interface EnvironmentVariables {
  readonly environment: CloudEnvironment;
  readonly variables: readonly EnvironmentVariable[];
}

/** What a row points at: a variable a service holds, or a key an environment lacks. */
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
    };

const REF_PATTERN = new RegExp(`^([se])\\.(.+)\\.(${KEY})$`);

const refSchema = z.string().transform((ref, context): RowRef => {
  const match = REF_PATTERN.exec(ref);
  if (!match) {
    context.addIssue({ code: z.ZodIssueCode.custom });
    return z.NEVER;
  }
  const [, prefix, owner, key] = match;
  return prefix === "s"
    ? { kind: "service", serviceId: owner, key }
    : { kind: "environment", environmentId: owner, key };
});

/** Reads a row id the browser sent, `undefined` when it is not one. */
export function parseRef(ref: unknown): RowRef | undefined {
  return refSchema.safeParse(ref).data;
}

/** The row id of a ref: `s.<serviceId>.<key>` or `e.<environmentId>.<key>`. */
export function formatRef(ref: RowRef): string {
  return ref.kind === "service"
    ? `s.${ref.serviceId}.${ref.key}`
    : `e.${ref.environmentId}.${ref.key}`;
}

interface RowBase {
  readonly ref: string;
  readonly environmentId: string;
  readonly environmentName: string;
  readonly key: string;
  /** The config paths `envOverrides` maps the key to. */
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
 * `missing` is an `envOverrides` key no service of the environment holds. A
 * secret row has no value: Antelope Cloud never sends one back.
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
  | (RowBase & { readonly state: "missing" });

/** The state of a row. */
export type RowState = VariableRow["state"];

/** The row of each state. */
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
  return row.state === "missing" ? "" : row.serviceName;
}

function rowOrder(left: VariableRow, right: VariableRow): number {
  return (
    STATE_ORDER[left.state] - STATE_ORDER[right.state] ||
    left.key.localeCompare(right.key) ||
    serviceNameOf(left).localeCompare(serviceNameOf(right))
  );
}

function environmentRows(
  { environment, variables }: EnvironmentVariables,
  feeds: ReadonlyMap<string, readonly string[]>,
): VariableRow[] {
  const wired = variables.filter(({ origin }) => origin.type === "resource");
  const held = variables.map((variable) =>
    heldRow(
      environment,
      variable,
      feeds.get(variable.key) ?? [],
      wired.some(
        ({ key, serviceId }) =>
          key === variable.key && serviceId !== variable.serviceId,
      ),
    ),
  );
  const heldKeys = new Set(variables.map(({ key }) => key));
  const missing: VariableRow[] = [...feeds]
    .filter(([key]) => !heldKeys.has(key))
    .map(([key, paths]) => ({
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
    }));
  return [...held, ...missing].sort(rowOrder);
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
