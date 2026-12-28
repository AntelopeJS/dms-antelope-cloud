import { IsHTTPResult, type RequestContext } from "@antelopejs/interface-api";
import { authenticateRequestUser } from "@antelopejs/interface-dms/auth";

/**
 * Whether the reader of an open response may still read it: `gone` once the
 * DMS refuses them, `unknown` when it could not tell, as while its database
 * does not answer.
 */
export type ReaderAccess = "held" | "gone" | "unknown";

/** How many checks in a row may stay `unknown` before the response ends. */
const MAX_UNKNOWN_CHECKS = 4;
const HTTP_SERVER_ERROR = 500;

/**
 * Checks the session and the platform-owner role of a request again, as the
 * guard of a module page did when the request came in. Never rejects.
 */
export async function readOwnerAccess(
  context: RequestContext,
): Promise<ReaderAccess> {
  try {
    const user = await authenticateRequestUser(context);
    return user.owner ? "held" : "gone";
  } catch (error) {
    return IsHTTPResult(error) && error.getStatus() < HTTP_SERVER_ERROR
      ? "gone"
      : "unknown";
  }
}

/**
 * A signal for a response that stays open: it aborts with `closed`, or at the
 * first check, one every `intervalMs`, that finds the access gone.
 * {@link MAX_UNKNOWN_CHECKS} `unknown` checks in a row count as gone.
 */
export function whileAllowed(
  closed: AbortSignal,
  readAccess: () => Promise<ReaderAccess>,
  intervalMs: number,
): AbortSignal {
  const over = new AbortController();
  let unknownChecks = 0;
  const check = async () => {
    const access = await readAccess();
    unknownChecks = access === "unknown" ? unknownChecks + 1 : 0;
    if (access === "gone" || unknownChecks === MAX_UNKNOWN_CHECKS) over.abort();
  };
  const timer = setInterval(() => void check(), intervalMs);
  over.signal.addEventListener("abort", () => clearInterval(timer));
  closed.addEventListener("abort", () => over.abort());
  if (closed.aborted) over.abort();
  return over.signal;
}
