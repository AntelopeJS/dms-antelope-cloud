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

/**
 * Logs one call of the Cloud API in a line: `POST /path 409 error.code`. A
 * call that gave no answer or a refusal is a warning, a write is information,
 * a read that succeeded is debug output.
 */
export function logCloudCall({
  method,
  path,
  status,
  code,
}: CloudCallLog): void {
  if (status === null) {
    channel.Warn(`${method} ${path} no answer`);
    return;
  }
  const line = [method, path, status, code].filter((part) => part !== null);
  if (status >= HTTP_ERROR) channel.Warn(line.join(" "));
  else if (method === "GET") channel.Debug(line.join(" "));
  else channel.Info(line.join(" "));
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
