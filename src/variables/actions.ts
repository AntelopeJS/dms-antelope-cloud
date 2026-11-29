import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { z } from "zod";
import { announce } from "../connection/announce";
import { type CloudRead, readCloud } from "../connection/cloud";
import { readConnection } from "../connection/current";
import { revokedError } from "../connection/revoked";
import { parseRef, type RowRef, variableKeySchema } from "./model";

/** Why a route of the Variables page refuses a request. */
export interface Refusal {
  readonly status: number;
  readonly error: string;
}

const MESSAGE_KEY_PREFIX = "$dms_antelope_cloud.errors.";

const NOT_CONNECTED: Refusal = { status: 409, error: "not_connected" };
const NO_PROJECT: Refusal = { status: 400, error: "project_required" };
const INVALID: Refusal = { status: 400, error: "invalid_variable" };
const UNKNOWN: Refusal = { status: 404, error: "unknown_variable" };
const EXISTS: Refusal = { status: 409, error: "variable_exists" };
const REFUSED: Refusal = { status: 422, error: "variable_refused" };

type FailedRead = Exclude<CloudRead<unknown>, { kind: "ok" }>;

const CLOUD_FAILURES: Record<
  Exclude<FailedRead["kind"], "revoked">,
  Refusal
> = {
  missing: { status: 422, error: "unknown_project" },
  forbidden: { status: 409, error: "cloud_forbidden" },
  unreachable: { status: 502, error: "cloud_unreachable" },
};

/**
 * How a route refuses once AntelopeJS Cloud gave the project no answer: a
 * refused token as a revoked sign-in, or as the refused token of a
 * development environment.
 */
export function failedReadRefusal(read: FailedRead): Refusal {
  return read.kind === "revoked"
    ? { status: 409, error: revokedError(read) }
    : CLOUD_FAILURES[read.kind];
}

const WRITE_REFUSALS = new Map<number, Refusal>([
  [400, REFUSED],
  [404, UNKNOWN],
  [409, REFUSED],
  [422, REFUSED],
]);

const value = z.string().min(1);
const serviceId = z.string().min(1);
const secret = z.boolean().optional();

const newVariableSchema = z.object({
  serviceId,
  key: variableKeySchema,
  value,
  secret,
});

const valueBodySchema = z.object({
  value,
  serviceId: serviceId.optional(),
  secret,
});

/** A variable to create on a service, as a secret unless `secret` is `false`. */
export type NewVariable = z.infer<typeof newVariableSchema>;

/**
 * What Set value sends: the new value, and for a missing row the service to
 * create it on and whether it is a secret.
 */
export type ValueBody = z.infer<typeof valueBodySchema>;

type HeldRef = Extract<RowRef, { kind: "service" }>;

function refuse({ status, error }: Refusal): HTTPResult {
  return new HTTPResult(status, {
    error,
    message: `${MESSAGE_KEY_PREFIX}${error}`,
  });
}

function parseTarget(ref: string): RowRef {
  const target = parseRef(ref);
  if (!target) throw refuse(UNKNOWN);
  return target;
}

/** Reads the body of the Add variable dialog, `undefined` when it is not a variable. */
export function parseNewVariable(
  body: Parameters<typeof newVariableSchema.safeParse>[0],
): NewVariable | undefined {
  return newVariableSchema.safeParse(body).data;
}

/** Reads the body of the Set value dialog, `undefined` when it holds no value. */
export function parseValueBody(
  body: Parameters<typeof valueBodySchema.safeParse>[0],
): ValueBody | undefined {
  return valueBodySchema.safeParse(body).data;
}

/** What a write to the project did: it went through, or why it is refused. */
export type Outcome = "written" | Refusal;

/** A write to the project the tenant publishes, with the Cloud API signed in. */
export type ProjectWrite = (
  api: CloudApi,
  projectId: string,
) => Promise<Outcome>;

/**
 * Sends one write of a variable: `written`, or the refusal of a write
 * AntelopeJS Cloud refuses.
 *
 * @throws What is not such a refusal: a revoked token, or no answer
 */
export async function send(write: () => Promise<void>): Promise<Outcome> {
  try {
    await write();
    return "written";
  } catch (error) {
    const refusal =
      error instanceof CloudApiError
        ? WRITE_REFUSALS.get(error.status)
        : undefined;
    if (refusal) return refusal;
    throw error;
  }
}

async function environmentOf(
  api: CloudApi,
  projectId: string,
  service: string,
): Promise<string | undefined> {
  const { environments } = await api.readProject(projectId);
  return environments.find(({ services }) =>
    services.some(({ id }) => id === service),
  )?.id;
}

async function holds(
  api: CloudApi,
  projectId: string,
  environmentId: string,
  ref: { readonly serviceId: string; readonly key: string },
): Promise<boolean> {
  const { variables } = await api.listVariables(projectId, environmentId);
  return variables.some(
    ({ serviceId, key }) => serviceId === ref.serviceId && key === ref.key,
  );
}

/**
 * Runs a write on the project the tenant publishes, signed in with its
 * stored token.
 *
 * @throws The refusal of a tenant without a project, of a failed call, or
 * the one `act` answers
 */
export async function write(
  tenantId: string,
  act: ProjectWrite,
): Promise<void> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  const { projectId } = stored;
  if (projectId === null) throw refuse(NO_PROJECT);
  const result = await readCloud(stored, (api) => act(api, projectId));
  if (result.kind === "revoked") await announce(tenantId);
  if (result.kind !== "ok") throw refuse(failedReadRefusal(result));
  if (result.value !== "written") throw refuse(result.value);
}

function create(
  variable: NewVariable,
  inEnvironment: string | undefined,
): ProjectWrite {
  return async (api, projectId) => {
    const { serviceId, key } = variable;
    const environmentId = await environmentOf(api, projectId, serviceId);
    if (
      environmentId === undefined ||
      (inEnvironment !== undefined && inEnvironment !== environmentId)
    ) {
      return UNKNOWN;
    }
    if (await holds(api, projectId, environmentId, variable)) return EXISTS;
    return send(async () => {
      await api.setVariable(projectId, environmentId, serviceId, key, {
        value: variable.value,
        secret: variable.secret ?? true,
      });
    });
  };
}

function onHeld(
  target: HeldRef,
  change: (
    api: CloudApi,
    projectId: string,
    environmentId: string,
  ) => Promise<void>,
): ProjectWrite {
  return async (api, projectId) => {
    const environmentId = await environmentOf(api, projectId, target.serviceId);
    if (
      environmentId === undefined ||
      !(await holds(api, projectId, environmentId, target))
    ) {
      return UNKNOWN;
    }
    return send(() => change(api, projectId, environmentId));
  };
}

/** Creates a variable on a service of the project. A key the service holds already is refused. */
export async function addVariable(
  tenantId: string,
  variable: NewVariable | undefined,
): Promise<void> {
  if (!variable) throw refuse(INVALID);
  await write(tenantId, create(variable, undefined));
}

/**
 * Sets the value of the row `ref` names. A held variable keeps its kind; a
 * missing row is created on the service the body names, which must run in
 * the row's environment, or on the one service the row is missing on.
 */
export async function setValue(
  tenantId: string,
  ref: string,
  body: ValueBody | undefined,
): Promise<void> {
  if (!body) throw refuse(INVALID);
  const target = parseTarget(ref);
  if (target.kind === "environment") {
    if (body.serviceId === undefined) throw refuse(INVALID);
    const variable = { ...body, serviceId: body.serviceId, key: target.key };
    await write(tenantId, create(variable, target.environmentId));
    return;
  }
  if (target.kind === "missing") {
    const variable = { ...body, serviceId: target.serviceId, key: target.key };
    await write(tenantId, create(variable, undefined));
    return;
  }
  await write(
    tenantId,
    onHeld(target, async (api, projectId, environmentId) => {
      await api.setVariable(
        projectId,
        environmentId,
        target.serviceId,
        target.key,
        { value: body.value },
      );
    }),
  );
}

export async function removeVariable(
  tenantId: string,
  ref: string,
): Promise<void> {
  const target = parseTarget(ref);
  if (target.kind !== "service") throw refuse(UNKNOWN);
  await write(
    tenantId,
    onHeld(target, (api, projectId, environmentId) =>
      api.deleteVariable(
        projectId,
        environmentId,
        target.serviceId,
        target.key,
      ),
    ),
  );
}
