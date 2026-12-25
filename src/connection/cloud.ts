import {
  CloudApi,
  CloudApiError,
  type EndpointOptions,
} from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { type ActiveConnection, isManaged } from "./current";
import { asErrorCode, loggedFetch } from "./logged-fetch";
import { open } from "./seal";

const CLOUD_TIMEOUT_MS = 10_000;

/**
 * What a read of the Cloud API with a workspace's token gave: the value, a
 * token the API refuses (`revoked`), a resource it does not know (`missing`),
 * a request the token is not allowed to make (`forbidden`, with its error
 * code), or no usable answer (`unreachable`). A refused token says whose it
 * is: the one a Cloud development environment gave the module (`managed`),
 * or a person's stored sign-in.
 */
export type CloudRead<T> =
  | { kind: "ok"; value: T }
  | { kind: "revoked"; managed: boolean }
  | { kind: "missing"; code?: string }
  | { kind: "forbidden"; code: string }
  | { kind: "unreachable"; status?: number; code?: string };

/**
 * What a call of the Cloud API gave: what a read gives, or a request
 * AntelopeJS Cloud refused with another client error (`refused`), its status
 * and its error code.
 */
export type CloudCall<T> =
  | CloudRead<T>
  | { kind: "refused"; status: number; code: string };

/** A call of the Cloud API that gave no value. */
export type CloudFailure = Exclude<CloudCall<unknown>, { kind: "ok" }>;

/**
 * What AntelopeJS Cloud answered to a call that gave no value: its HTTP
 * status and error code, `null` where it sent none, as when it did not
 * answer at all.
 */
export interface CloudAnswer {
  readonly status: number | null;
  readonly code: string | null;
}

/** What AntelopeJS Cloud answered, in a few words: `503 cloud.errors.unavailable`, or `no answer`. */
export function answerText({ status, code }: CloudAnswer): string {
  return status === null
    ? "no answer"
    : [status, code].filter((part) => part !== null).join(" ");
}

const UNREACHABLE: Extract<CloudFailure, { kind: "unreachable" }> = {
  kind: "unreachable",
};

/** The code of a refusal that names none, as the SDK gives it. */
const NO_CODE = "api_error";

const CLIENT_ERRORS = { from: 400, to: 499 };
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

function revoked(connection: ActiveConnection): CloudFailure {
  return { kind: "revoked", managed: isManaged(connection) };
}

function failureOf(
  error: CloudApiError,
  connection: ActiveConnection,
): CloudFailure {
  const { status } = error;
  const code = asErrorCode(error.code) ?? NO_CODE;
  if (status === HTTP_UNAUTHORIZED) return revoked(connection);
  if (status === HTTP_NOT_FOUND) return { kind: "missing", code };
  if (status === HTTP_FORBIDDEN) return { kind: "forbidden", code };
  return status >= CLIENT_ERRORS.from && status <= CLIENT_ERRORS.to
    ? { kind: "refused", status, code }
    : { kind: "unreachable", status, code };
}

/** What AntelopeJS Cloud answered to a failed call, as far as it did. */
export function answerOf(failure: CloudFailure): CloudAnswer {
  switch (failure.kind) {
    case "revoked":
      return { status: HTTP_UNAUTHORIZED, code: null };
    case "forbidden":
      return { status: HTTP_FORBIDDEN, code: failure.code };
    case "missing":
      return { status: HTTP_NOT_FOUND, code: failure.code ?? null };
    case "refused":
      return { status: failure.status, code: failure.code };
    case "unreachable":
      return { status: failure.status ?? null, code: failure.code ?? null };
  }
}

/** How a read reaches the cloud. Without a signal, each answer has 10 s. */
export interface CloudReadOptions {
  /**
   * Ends the read when it aborts, and lifts the timeout: a stream lives
   * until then.
   */
  readonly signal?: AbortSignal;
}

const timedFetch: typeof fetch = loggedFetch((input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) }),
);

function boundFetch(signal: AbortSignal): typeof fetch {
  return loggedFetch((input, init) =>
    fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    }),
  );
}

/**
 * Where the SDK sends its requests: the module's `apiUrl`, with a timeout on
 * each answer, or bound to `signal` when one is given.
 */
export function endpoint(options: CloudReadOptions = {}): EndpointOptions {
  const { signal } = options;
  return {
    baseUrl: cloudSettings().apiUrl.href,
    fetch: signal ? boundFetch(signal) : timedFetch,
  };
}

function tokenOf(connection: ActiveConnection): string {
  const { managed, sealingKey } = cloudSettings();
  if (!isManaged(connection)) {
    return open(sealingKey, connection._id, connection.token);
  }
  if (!managed) throw new Error("antelope-cloud: no managed token is set");
  return managed.token;
}

/**
 * Calls the Cloud API signed in with the workspace's token: the stored one,
 * or the one a Cloud development environment gave the module. A stored token
 * this server can no longer open, after `secretKey` changed, reads as
 * `revoked`.
 */
export async function callCloud<T>(
  connection: ActiveConnection,
  call: (api: CloudApi) => Promise<T>,
  options: CloudReadOptions = {},
): Promise<CloudCall<T>> {
  let api: CloudApi;
  try {
    api = new CloudApi({ ...endpoint(options), token: tokenOf(connection) });
  } catch {
    return revoked(connection);
  }
  try {
    return { kind: "ok", value: await call(api) };
  } catch (error) {
    return error instanceof CloudApiError
      ? failureOf(error, connection)
      : UNREACHABLE;
  }
}

/**
 * Reads the Cloud API as {@link callCloud} calls it, a refused read reading
 * as `unreachable`.
 */
export async function readCloud<T>(
  connection: ActiveConnection,
  read: (api: CloudApi) => Promise<T>,
  options: CloudReadOptions = {},
): Promise<CloudRead<T>> {
  const answer = await callCloud(connection, read, options);
  return answer.kind === "refused" ? UNREACHABLE : answer;
}
