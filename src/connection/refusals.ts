import type { CloudApi } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { announce } from "./announce";
import { type CloudFailure, callCloud } from "./cloud";
import type { ConnectedConnection } from "./store";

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

const SIGN_IN_REVOKED = conflict("sign_in_revoked");
const CLOUD_REFUSED = conflict("cloud_refused");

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
 * and a request it refused, by its error code (`codes`).
 */
export interface CloudRefusals {
  readonly missing: Refusal;
  readonly codes?: ReadonlyMap<string, Refusal>;
}

/** The refusal of a call AntelopeJS Cloud did not answer with a value. */
export function cloudRefusal(
  failure: CloudFailure,
  refusals: CloudRefusals,
): Refusal {
  if (failure.kind === "revoked") return SIGN_IN_REVOKED;
  if (failure.kind === "missing") return refusals.missing;
  if (failure.kind === "unreachable") return CLOUD_UNREACHABLE;
  return refusals.codes?.get(failure.code) ?? CLOUD_REFUSED;
}

/**
 * What a page route answers for a failed call. When AntelopeJS Cloud refused
 * the token, the tenant's open pages read the connection again and show the
 * sign-in as revoked.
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
  connection: ConnectedConnection,
  call: (api: CloudApi) => Promise<T>,
  refusals: CloudRefusals,
): Promise<T> {
  const answer = await callCloud(connection, call);
  if (answer.kind !== "ok") {
    throw await refuseCloud(connection._id, answer, refusals);
  }
  return answer.value;
}
