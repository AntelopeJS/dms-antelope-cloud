import type { ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { Reply } from "./mock-cloud-api";
import type { MockEvent } from "./mock-cloud-feed";

function sseFrame({ event, data, id }: MockEvent): string {
  const idLine = id === undefined ? "" : `id: ${id}\n`;
  return `event: ${event}\n${idLine}data: ${JSON.stringify(data)}\n\n`;
}

async function stream(
  response: ServerResponse,
  events: NonNullable<Reply["events"]>,
): Promise<void> {
  const closed = new AbortController();
  response.once("close", () => closed.abort());
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  response.flushHeaders();
  for await (const event of events(closed.signal)) {
    if (closed.signal.aborted) break;
    response.write(sseFrame(event));
  }
  response.end();
}

/** Writes `reply` as the answer: its events as a stream, else its body or text. */
export async function send(
  response: ServerResponse,
  reply: Reply,
): Promise<void> {
  if (reply.delayMs) await sleep(reply.delayMs);
  if (reply.events) return stream(response, reply.events);
  if (reply.isDropped) {
    response.destroy();
    return;
  }
  response.writeHead(reply.status, {
    "content-type": "application/json",
    ...reply.headers,
  });
  response.end(reply.body ? JSON.stringify(reply.body) : reply.text);
}
