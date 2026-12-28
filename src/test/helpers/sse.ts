import { setTimeout as sleep } from "node:timers/promises";
import { API_ORIGIN } from "../stack";
import { ownerToken } from "./api";

/** One server-sent event as the tests read it. */
export interface SseFrame {
  event: string;
  id: string | null;
  retry: string | null;
  data: string;
}

/** A server-sent event stream of the DMS API, read as the owner. */
export interface SseStream {
  readonly status: number;
  /** Every frame received so far, comment frames left out. */
  readonly frames: readonly SseFrame[];
  /** Whether the server ended the response. */
  readonly ended: boolean;
  /** Waits until `holds` accepts the frames, the response ends or the wait runs out. */
  until(holds: (frames: readonly SseFrame[]) => boolean): Promise<SseFrame[]>;
  /** Waits until the response ends or the wait runs out. */
  end(): Promise<SseFrame[]>;
  /** Leaves, as a browser tab closing would. */
  close(): void;
}

const POLL_MS = 20;
const WAIT_MS = 5_000;

function parseFrame(text: string): SseFrame | null {
  const frame: SseFrame = { event: "message", id: null, retry: null, data: "" };
  let hasData = false;
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon);
    const value = line.slice(colon + 1).trimStart();
    if (name === "event") frame.event = value;
    if (name === "id") frame.id = value;
    if (name === "retry") frame.retry = value;
    if (name === "data") {
      frame.data = value;
      hasData = true;
    }
  }
  return hasData ? frame : null;
}

async function readFrames(
  body: ReadableStream<Uint8Array>,
  frames: SseFrame[],
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const frame = parseFrame(part);
      if (frame) frames.push(frame);
    }
  }
}

/** Opens `path` as the owner, or as the holder of `token`. */
export async function openStream(
  path: string,
  token?: string,
): Promise<SseStream> {
  const controller = new AbortController();
  const headers = new Headers({
    "x-antelopejs-namespace": "default",
    authorization: `Bearer ${token ?? (await ownerToken())}`,
  });
  const response = await fetch(new URL(path, API_ORIGIN), {
    headers,
    signal: controller.signal,
  });
  const frames: SseFrame[] = [];
  let ended = !response.ok || !response.body;
  if (response.ok && response.body) {
    void readFrames(response.body, frames)
      .catch(() => undefined)
      .finally(() => {
        ended = true;
      });
  }
  const until = async (holds: (shown: readonly SseFrame[]) => boolean) => {
    const deadline = Date.now() + WAIT_MS;
    while (!holds(frames) && !ended && Date.now() < deadline) {
      await sleep(POLL_MS);
    }
    return [...frames];
  };
  return {
    status: response.status,
    frames,
    get ended() {
      return ended;
    },
    until,
    end: () => until(() => false),
    close: () => controller.abort(),
  };
}

/**
 * Opens `path` as the owner and leaves `delayMs` later, even if the server
 * has not answered yet, as a browser tab closing mid-request would.
 */
export async function leaveAfter(path: string, delayMs: number): Promise<void> {
  const controller = new AbortController();
  const headers = new Headers({
    "x-antelopejs-namespace": "default",
    authorization: `Bearer ${await ownerToken()}`,
  });
  fetch(new URL(path, API_ORIGIN), {
    headers,
    signal: controller.signal,
  }).catch(() => undefined);
  await sleep(delayMs);
  controller.abort();
}

/** Each frame as `event id data`, the shape the tests compare. */
export function shown(frames: readonly SseFrame[]): string[] {
  return frames.map(({ event, id, data }) =>
    [event, id, data].filter((part) => part !== null).join(" "),
  );
}
