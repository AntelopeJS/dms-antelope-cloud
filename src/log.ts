import { Logging } from "@antelopejs/interface-core/logging";

const channel = new Logging.Channel("antelope-cloud");

const HTTP_ERROR = 400;

/**
 * A call of the Cloud API as the module logs it: never its token, its body
 * nor the query it was sent with, which may carry a secret or a value.
 */
export interface CloudCallLog {
  readonly method: string;
  /** The path of the request, without its query. */
  readonly path: string;
  /** The HTTP status AntelopeJS Cloud answered, `null` for no answer. */
  readonly status: number | null;
  /** The error code of an answer that refused the call. */
  readonly code: string | null;
}

/** POST requests that only read: the plan of the databases an apply would create. */
const READING_POSTS = [/\/resource-plan$/u];

/** The answers a sign-in poll gets while it waits, which are not refusals. */
const SIGN_IN_POLL = /\/api\/cloud\/cli\/token$/u;
const WAITING_CODES = new Set(["authorization_pending", "slow_down"]);

/** Whether a call of the Cloud API only reads. */
export function isRead({
  method,
  path,
}: Pick<CloudCallLog, "method" | "path">): boolean {
  return (
    method === "GET" ||
    (method === "POST" && READING_POSTS.some((reading) => reading.test(path)))
  );
}

function isExpected({ path, code }: CloudCallLog): boolean {
  return code !== null && SIGN_IN_POLL.test(path) && WAITING_CODES.has(code);
}

/**
 * Logs one call of the Cloud API in a line: `POST /path 409 error.code`. A
 * call that gave no answer or a refusal is a warning, a write is information,
 * a read that succeeded, a POST that only reads and an answer the call waits
 * for, such as a sign-in nobody approved yet, are debug output.
 */
export function logCloudCall(call: CloudCallLog): void {
  const { method, path, status, code } = call;
  if (status === null) {
    channel.Warn(`${method} ${path} no answer`);
    return;
  }
  const line = [method, path, status, code]
    .filter((part) => part !== null)
    .join(" ");
  if (isExpected(call)) channel.Debug(line);
  else if (status >= HTTP_ERROR) channel.Warn(line);
  else if (isRead(call)) channel.Debug(line);
  else channel.Info(line);
}

/**
 * Logs a decision of the plan, the apply or the publish in a line. The line
 * names what was decided, never a token, a secret nor the value of a variable.
 */
export function logDecision(message: string): void {
  channel.Info(message);
}

/**
 * Logs what the plan reads of an environment as debug output: the pages ask
 * again every time they open, so it is not information.
 */
export function logPlan(message: string): void {
  channel.Debug(message);
}
