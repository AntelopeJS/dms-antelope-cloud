import type { CloudApi } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { announce } from "./announce";
import { type CloudFailure, callCloud } from "./cloud";
import { type ActiveConnection, readConnection } from "./current";
import { revokedError } from "./revoked";

/**
 * Why a page route refuses a request: its HTTP status, and the error whose
 * text the dashboard shows, under `dms_antelope_cloud.errors` in the
 * frontend's locale files.
 */
export interface Refusal {
  readonly status: number;
  readonly error: string;
}

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;

const MESSAGE_KEY_PREFIX = "$dms_antelope_cloud.errors.";

/** A refusal with a 400 status. */
export function badRequest(error: string): Refusal {
  return { status: HTTP_BAD_REQUEST, error };
}

/** A refusal with a 409 status. */
export function conflict(error: string): Refusal {
  return { status: HTTP_CONFLICT, error };
}

/** A refusal with a 422 status. */
export function unprocessable(error: string): Refusal {
  return { status: HTTP_UNPROCESSABLE, error };
}

/** AntelopeJS Cloud gave no usable answer. */
export const CLOUD_UNREACHABLE: Refusal = {
  status: HTTP_BAD_GATEWAY,
  error: "cloud_unreachable",
};

/** The workspace is not signed in to AntelopeJS Cloud. */
export const NOT_CONNECTED = conflict("not_connected");

const NO_PROJECT = conflict("no_project");

/** A signed-in workspace and the project this DMS publishes. */
export interface LinkedProject {
  readonly connection: ActiveConnection;
  readonly projectId: string;
}

/**
 * The stored sign-in and its project, for an action that requires both.
 *
 * @throws The `not_connected` or `no_project` refusal.
 */
export async function linkedProject(tenantId: string): Promise<LinkedProject> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse(NOT_CONNECTED);
  if (stored.projectId === null) throw refuse(NO_PROJECT);
  return { connection: stored, projectId: stored.projectId };
}

/** The connection is the one AntelopeJS Cloud manages, which no one signs in to or out of here. */
export const MANAGED_CONNECTION = conflict("managed_connection");

const CLOUD_REFUSED = conflict("cloud_refused");
const CLOUD_FORBIDDEN = conflict("cloud_forbidden");

/** What the page route answers for a refusal. */
export function refuse({ status, error }: Refusal): HTTPResult {
  return new HTTPResult(status, {
    error,
    message: `${MESSAGE_KEY_PREFIX}${error}`,
  });
}

/**
 * How a page refuses a call AntelopeJS Cloud did not answer with a value, past
 * the token and the API being down: a resource it does not know (`missing`),
 * and a request it refused, by its error code (`codes`), which a request the
 * token is not allowed to make (`forbidden`) is looked up by too.
 */
export interface CloudRefusals {
  readonly missing: Refusal;
  readonly codes?: ReadonlyMap<string, Refusal>;
}

/**
 * The refusal of a call AntelopeJS Cloud did not answer with a value. A
 * refused token reads as a revoked sign-in, or as the refused token of a
 * development environment, which nobody signs in again for.
 */
export function cloudRefusal(
  failure: CloudFailure,
  refusals: CloudRefusals,
): Refusal {
  if (failure.kind === "revoked") return conflict(revokedError(failure));
  if (failure.kind === "missing") return refusals.missing;
  if (failure.kind === "unreachable") return CLOUD_UNREACHABLE;
  const refusal = refusals.codes?.get(failure.code);
  if (refusal) return refusal;
  return failure.kind === "forbidden" ? CLOUD_FORBIDDEN : CLOUD_REFUSED;
}

/**
 * What a page route answers for a failed call. When AntelopeJS Cloud refused
 * the token, the tenant's open pages read the connection again and show it
 * as refused.
 */
export async function refuseCloud(
  tenantId: string,
  failure: CloudFailure,
  refusals: CloudRefusals,
): Promise<HTTPResult> {
  if (failure.kind === "revoked") await announce(tenantId);
  return refuse(cloudRefusal(failure, refusals));
}

/**
 * Calls the Cloud API with a tenant's connection.
 *
 * @throws The page route's refusal of a call that gave no value.
 */
export async function callOrRefuse<T>(
  connection: ActiveConnection,
  call: (api: CloudApi) => Promise<T>,
  refusals: CloudRefusals,
): Promise<T> {
  const answer = await callCloud(connection, call);
  if (answer.kind !== "ok") {
    throw await refuseCloud(connection._id, answer, refusals);
  }
  return answer.value;
}
