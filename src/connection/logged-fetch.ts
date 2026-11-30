import { z } from "zod";
import { type CloudCallLog, logCloudCall } from "../log";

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

function codeOf(text: string): string | null {
  try {
    return errorCodeSchema.safeParse(JSON.parse(text)).data ?? null;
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
 * This is the one place every call of the Cloud API goes through.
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
