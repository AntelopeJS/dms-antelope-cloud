import { z } from "zod";
import { type CloudCallLog, isRead, logCloudCall } from "../log";
import { dropReadsInFlight } from "./shared-reads";

/** The error code an answer's body carries, as the SDK reads it. */
const errorCodeSchema = z.union([
  z.string(),
  z
    .object({
      code: z.string().optional(),
      error: z.string().optional(),
      message: z.string().optional(),
    })
    .transform(({ code, error, message }) => code ?? error ?? message ?? null),
]);

/** An error code: words of a name, such as `cloud.errors.limits.projects`. */
const ERROR_CODE = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*$/iu;
const MAX_CODE_LENGTH = 128;

/**
 * The error code `text` is, `null` for anything else: AntelopeJS Cloud sends
 * its codes where another server may send a sentence, which can quote what
 * the request carried.
 */
export function asErrorCode(text: string): string | null {
  return text.length <= MAX_CODE_LENGTH && ERROR_CODE.test(text) ? text : null;
}

function codeOf(text: string): string | null {
  try {
    const { data } = errorCodeSchema.safeParse(JSON.parse(text));
    return data ? asErrorCode(data) : null;
  } catch {
    return null;
  }
}

function requestOf(
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
): Pick<CloudCallLog, "method" | "path"> {
  const method = (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  const href = input instanceof Request ? input.url : input.toString();
  return { method, path: URL.parse(href)?.pathname ?? "" };
}

/**
 * Sends each request through `send` and logs it once: its method and path,
 * the status AntelopeJS Cloud answered and, for a refusal, its error code.
 * This is the one place every call of the Cloud API goes through, so a write
 * that settles, refused or lost included, drops the shared reads in flight.
 */
export function loggedFetch(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const { method, path } = requestOf(input, init);
    let response: Response;
    try {
      response = await send(input, init);
    } catch (error) {
      logCloudCall({ method, path, status: null, code: null });
      throw error;
    } finally {
      if (!isRead({ method, path })) dropReadsInFlight();
    }
    const code = response.ok
      ? null
      : codeOf(
          await response
            .clone()
            .text()
            .catch(() => ""),
        );
    logCloudCall({ method, path, status: response.status, code });
    return response;
  };
}
