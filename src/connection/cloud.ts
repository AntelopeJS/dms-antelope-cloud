import {
  CloudApi,
  CloudApiError,
  type EndpointOptions,
} from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { open } from "./seal";
import type { ConnectedConnection } from "./store";

const CLOUD_TIMEOUT_MS = 10_000;

/**
 * What a read of the Cloud API with a workspace's stored token gave: the
 * value, a token the API refuses (`revoked`), a resource it does not know
 * (`missing`), or no usable answer (`unreachable`).
 */
export type CloudRead<T> =
  | { kind: "ok"; value: T }
  | { kind: "revoked" }
  | { kind: "missing" }
  | { kind: "unreachable" };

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

const UNREACHABLE: Extract<CloudFailure, { kind: "unreachable" }> = {
  kind: "unreachable",
};
const REVOKED: CloudFailure = { kind: "revoked" };

const FAILURES_BY_STATUS = new Map<number, CloudFailure>([
  [401, REVOKED],
  [404, { kind: "missing" }],
]);

const CLIENT_ERRORS = { from: 400, to: 499 };

function failureOf({ status, code }: CloudApiError): CloudFailure {
  const known = FAILURES_BY_STATUS.get(status);
  if (known) return known;
  return status >= CLIENT_ERRORS.from && status <= CLIENT_ERRORS.to
    ? { kind: "refused", status, code }
    : UNREACHABLE;
}

/** How a read reaches the cloud. Without a signal, each answer has 10 s. */
export interface CloudReadOptions {
  /**
   * Ends the read when it aborts, and lifts the timeout: a stream lives
   * until then.
   */
  readonly signal?: AbortSignal;
}

const timedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS) });

function boundFetch(signal: AbortSignal): typeof fetch {
  return (input, init) =>
    fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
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

/**
 * Calls the Cloud API signed in with the workspace's stored token. A token
 * this server can no longer open, after `secretKey` changed, reads as
 * `revoked`.
 */
export async function callCloud<T>(
  connection: ConnectedConnection,
  call: (api: CloudApi) => Promise<T>,
  options: CloudReadOptions = {},
): Promise<CloudCall<T>> {
  let api: CloudApi;
  try {
    const token = open(
      cloudSettings().sealingKey,
      connection._id,
      connection.token,
    );
    api = new CloudApi({ ...endpoint(options), token });
  } catch {
    return REVOKED;
  }
  try {
    return { kind: "ok", value: await call(api) };
  } catch (error) {
    return error instanceof CloudApiError ? failureOf(error) : UNREACHABLE;
  }
}

/**
 * Reads the Cloud API as {@link callCloud} calls it, a refused read reading
 * as `unreachable`.
 */
export async function readCloud<T>(
  connection: ConnectedConnection,
  read: (api: CloudApi) => Promise<T>,
  options: CloudReadOptions = {},
): Promise<CloudRead<T>> {
  const answer = await callCloud(connection, read, options);
  return answer.kind === "refused" ? UNREACHABLE : answer;
}
