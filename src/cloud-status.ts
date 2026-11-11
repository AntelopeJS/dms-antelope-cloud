import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import { z } from "zod";

const HEALTH_PATH = "api/cloud/health";
const PROBE_TIMEOUT_MS = 3_000;
const TIMEOUT_ERROR = "TimeoutError";

const healthSchema = z.object({
  status: z.literal("ok"),
  revision: z.string().nullable(),
});

/** What a probe of the AntelopeJS Cloud API found. */
export type CloudStatus =
  | { state: "online"; revision: string | null }
  | { state: "unreachable"; reason: string };

/** Asks the health route of the AntelopeJS Cloud API whether the API is up. */
export async function probeCloud(apiUrl: URL): Promise<CloudStatus> {
  let response: Response;
  try {
    response = await fetch(new URL(HEALTH_PATH, apiUrl), {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === TIMEOUT_ERROR;
    const reason = timedOut
      ? `No answer within ${PROBE_TIMEOUT_MS / 1_000} s`
      : "Could not connect";
    return { state: "unreachable", reason };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { state: "unreachable", reason: `HTTP ${response.status}` };
  }
  const health = healthSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!health.success) {
    return {
      state: "unreachable",
      reason: "Not an AntelopeJS Cloud health answer",
    };
  }
  return { state: "online", revision: health.data.revision };
}

/** The rows the Connection page shows for an API and the status of its probe. */
export function connectionItems(
  apiUrl: URL,
  status: CloudStatus,
): KeyValueListItem[] {
  const host: KeyValueListItem = {
    id: "host",
    label: "API host",
    value: apiUrl.host,
    type: "mono",
  };
  if (status.state === "unreachable") {
    return [
      host,
      {
        id: "status",
        label: "Status",
        value: "Unreachable",
        type: "status",
        tone: "error",
        detail: status.reason,
      },
    ];
  }
  const online: KeyValueListItem = {
    id: "status",
    label: "Status",
    value: "Online",
    type: "status",
    tone: "success",
  };
  if (status.revision === null) return [host, online];
  return [
    host,
    online,
    { id: "revision", label: "Revision", value: status.revision, type: "mono" },
  ];
}
