import type { PassThrough } from "node:stream";
import {
  type CloudApi,
  CloudApiError,
  type EnvironmentHealth,
  type SseEvent,
} from "@antelopejs/cloud-sdk";
import { z } from "zod";
import { type CloudRead, readCloud } from "../connection/cloud";
import type { ActiveConnection } from "../connection/current";

const logLineSchema = z.object({
  at: z.string(),
  level: z.string(),
  message: z.string(),
  instance: z.string().nullable(),
});

/** A log line as the Logs page shows it. */
type LogLine = z.infer<typeof logLineSchema>;

/**
 * Where the stream stands. `live` and `sleeping` keep it open; `busy` ends
 * it until a retry; `not-deployed`, `ended` and `refused` end it for good.
 */
type LogStreamStatus =
  | "live"
  | "sleeping"
  | "busy"
  | "not-deployed"
  | "ended"
  | "refused";

/** One SSE frame of the relay: a line with the Cloud cursor as its id, or a status. */
type LogFrame =
  | { readonly kind: "line"; readonly cursor: string; readonly line: LogLine }
  | {
      readonly kind: "status";
      readonly status: LogStreamStatus;
      /** How long the browser waits before it opens the stream again. */
      readonly retryMs?: number;
    };

/** A read of an environment's health that is under way. */
export interface HealthRead {
  /**
   * When it started, in milliseconds since the epoch: a line a sleeping
   * service prints from then on means it woke.
   */
  readonly startedAt: number;
  /** Never rejects: a failed read is one of the {@link CloudRead} failures. */
  readonly answer: Promise<CloudRead<EnvironmentHealth>>;
}

/** What one relay serves. The service was checked to be the project's before it opened. */
export interface LogRelay {
  readonly connection: ActiveConnection;
  readonly serviceId: string;
  /** The health of the service's environment, which says whether the service sleeps. */
  readonly health: HealthRead;
  /** The cursor of the last line the browser received: the relay sends the lines after it. */
  readonly after: string | undefined;
  readonly out: PassThrough;
  /** Aborts when the browser goes away, or once its reader may no longer read the logs. */
  readonly closed: AbortSignal;
}

/** A comment frame this often keeps idle proxies from closing the response. */
const KEEPALIVE_MS = 15_000;
const BUSY_RETRY_MS = 1_000;
/** The longest wait a busy answer may ask of the viewer, whatever AntelopeJS Cloud says. */
const MAX_BUSY_RETRY_MS = 60_000;
const MS_PER_SECOND = 1000;
const HTTP_TOO_MANY_REQUESTS = 429;

type StreamEnd = Exclude<LogFrame, { kind: "line" }> | null;

const CLOSING_EVENTS = new Map<string, LogStreamStatus>([
  ["end", "ended"],
  ["not_deployed", "not-deployed"],
]);

function sseFrame(frame: LogFrame): string {
  if (frame.kind === "line") {
    return `event: line\nid: ${frame.cursor}\ndata: ${JSON.stringify(frame.line)}\n\n`;
  }
  const retry = frame.retryMs === undefined ? "" : `retry: ${frame.retryMs}\n`;
  const data = { status: frame.status, retryMs: frame.retryMs ?? null };
  return `event: status\n${retry}data: ${JSON.stringify(data)}\n\n`;
}

function busyFrame(retryAfterS: number | undefined): StreamEnd {
  return {
    kind: "status",
    status: "busy",
    retryMs:
      retryAfterS === undefined
        ? BUSY_RETRY_MS
        : Math.min(retryAfterS * MS_PER_SECOND, MAX_BUSY_RETRY_MS),
  };
}

/** Starts reading the health of an environment, for the relay to use once the service is checked. */
export function startHealthRead(
  connection: ActiveConnection,
  projectId: string,
  environmentId: string,
): HealthRead {
  return {
    startedAt: Date.now(),
    answer: readCloud(connection, (api) =>
      api.environments.health(projectId, environmentId),
    ),
  };
}

async function isSleeping(relay: LogRelay): Promise<boolean> {
  const health = await relay.health.answer;
  if (health.kind !== "ok") return false;
  const service = health.value.services.find(
    ({ serviceId }) => serviceId === relay.serviceId,
  );
  return service?.runtime?.phase === "sleeping";
}

async function forward(
  events: AsyncIterable<SseEvent>,
  write: (frame: LogFrame) => void,
): Promise<StreamEnd> {
  for await (const event of events) {
    const closing = CLOSING_EVENTS.get(event.event);
    if (closing) return { kind: "status", status: closing };
    if (event.event === "error") return null;
    const line = logLineSchema.safeParse(event.data);
    if (event.event === "log" && line.success && event.id !== undefined) {
      write({ kind: "line", cursor: event.id, line: line.data });
    }
  }
  return null;
}

/**
 * `write`, plus a `live` status before the first line a sleeping service
 * prints at or after `since`: the lines it printed before still arrive while
 * it sleeps, and a newer one means it woke.
 */
function wakingWrite(
  opened: LogFrame,
  since: number,
  write: (frame: LogFrame) => void,
): (frame: LogFrame) => void {
  let sleeping = opened.kind === "status" && opened.status === "sleeping";
  return (frame) => {
    if (
      sleeping &&
      frame.kind === "line" &&
      Date.parse(frame.line.at) >= since
    ) {
      sleeping = false;
      write({ kind: "status", status: "live" });
    }
    write(frame);
  };
}

async function streamLogs(
  api: CloudApi,
  relay: LogRelay,
  opened: LogFrame,
  write: (frame: LogFrame) => void,
): Promise<StreamEnd> {
  try {
    return await forward(
      api.logs(relay.serviceId, {
        follow: true,
        lastEventId: relay.after,
        onOpen: () => write(opened),
      }),
      write,
    );
  } catch (error) {
    if (
      error instanceof CloudApiError &&
      error.status === HTTP_TOO_MANY_REQUESTS
    ) {
      return busyFrame(error.retryAfterS);
    }
    throw error;
  }
}

const READ_ENDS: Readonly<
  Record<Exclude<CloudRead<unknown>["kind"], "ok">, StreamEnd>
> = {
  revoked: { kind: "status", status: "refused" },
  missing: { kind: "status", status: "not-deployed" },
  forbidden: { kind: "status", status: "refused" },
  unreachable: null,
};

/**
 * Streams one service's logs to `out` as {@link LogFrame}s, after the cursor
 * the browser sent: the Cloud cursor passes through as each line's SSE id,
 * and back to the Cloud as `Last-Event-ID`.
 * It sends `live` (or `sleeping`, when every replica is scaled to zero) once
 * the Cloud accepts the read, then the lines, then ends `out`: after a
 * closing status, or with none when the stream dropped, which the browser
 * reads as a cue to reconnect. `closed` aborts the Cloud read, and ends `out`
 * with no status.
 * Never throws.
 */
export async function relayLogs(relay: LogRelay): Promise<void> {
  const { out, closed } = relay;
  const write = (frame: LogFrame) => {
    if (!closed.aborted) out.write(sseFrame(frame));
  };
  const keepalive = setInterval(() => {
    if (!closed.aborted) out.write(": keep-alive\n\n");
  }, KEEPALIVE_MS);
  try {
    const opened: LogFrame = {
      kind: "status",
      status: (await isSleeping(relay)) ? "sleeping" : "live",
    };
    const relayed = wakingWrite(opened, relay.health.startedAt, write);
    const read = await readCloud(
      relay.connection,
      (api) => streamLogs(api, relay, opened, relayed),
      { signal: closed },
    );
    const end = read.kind === "ok" ? read.value : READ_ENDS[read.kind];
    if (end) write(end);
  } finally {
    clearInterval(keepalive);
    out.end();
  }
}
