import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { z } from "zod";

const healthAnswerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ok"), revision: z.string().nullable() }),
  z.object({
    kind: z.literal("error"),
    status: z.number().int().min(400).max(599),
  }),
  z.object({ kind: z.literal("body"), body: z.string() }),
  z.object({ kind: z.literal("silent") }),
]);

/**
 * How the mock answers `GET /api/cloud/health`: a health answer (`ok`), an
 * HTTP error (`error`), a 200 carrying `body` verbatim (`body`), or no answer
 * at all (`silent`).
 */
export type HealthAnswer = z.infer<typeof healthAnswerSchema>;

/**
 * A local stand-in for the Antelope Cloud API.
 *
 * Another process drives it over HTTP below `/__mock/`:
 * `GET /__mock/requests` answers `{ requests }`, `POST /__mock/health` takes a
 * {@link HealthAnswer}, and `POST /__mock/reset` calls {@link MockCloud.reset}.
 * Those calls are not recorded.
 */
export interface MockCloud {
  /** Its base URL, such as `http://127.0.0.1:5198`. */
  readonly origin: string;
  /** Every request it received, in order, as `"METHOD /path"`. */
  readonly requests: readonly string[];
  /** Sets how the health route answers from now on. */
  setHealth(answer: HealthAnswer): void;
  /** Forgets the recorded requests and answers health as it did at start. */
  reset(): void;
  /** Stops listening and drops open connections. Calling it again does nothing. */
  close(): Promise<void>;
}

/** Where the mock listens. An unset port takes a free one. */
export interface MockCloudOptions {
  host?: string;
  port?: number;
}

interface MockState {
  health: HealthAnswer;
  requests: string[];
}

interface Reply {
  status: number;
  body?: object;
  /** Sent verbatim instead of `body`. */
  text?: string;
}

/** The path below which the mock takes orders instead of acting as the cloud. */
const CONTROL_PREFIX = "/__mock/";

/** The health answer of a mock that nobody configured. */
const DEFAULT_HEALTH: HealthAnswer = {
  kind: "ok",
  revision: "mock-revision",
};

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const NO_CONTENT: Reply = { status: 204 };
const BAD_REQUEST: Reply = { status: 400, body: { error: "bad_request" } };

const CLOUD_ROUTES = new Map<string, (state: MockState) => Reply | null>([
  ["GET /api/cloud/health", ({ health }) => healthReply(health)],
]);

const CONTROL_ROUTES = new Map<
  string,
  (state: MockState, body: string) => Reply
>([
  [
    `GET ${CONTROL_PREFIX}requests`,
    (state) => ({ status: 200, body: { requests: state.requests } }),
  ],
  [
    `POST ${CONTROL_PREFIX}health`,
    (state, body) => {
      state.health = healthAnswerSchema.parse(JSON.parse(body));
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}reset`,
    (state) => {
      resetState(state);
      return NO_CONTENT;
    },
  ],
]);

function resetState(state: MockState): void {
  state.health = DEFAULT_HEALTH;
  state.requests = [];
}

function healthReply(health: HealthAnswer): Reply | null {
  if (health.kind === "silent") return null;
  if (health.kind === "body") return { status: 200, text: health.body };
  if (health.kind === "error") {
    return { status: health.status, body: { error: "unavailable" } };
  }
  return { status: 200, body: { status: "ok", revision: health.revision } };
}

function requestPath(request: IncomingMessage): string {
  return new URL(request.url ?? "/", "http://mock.invalid").pathname;
}

function isNetworkAddress(
  address: ReturnType<Server["address"]>,
): address is AddressInfo {
  return typeof address === "object" && address !== null;
}

function send(response: ServerResponse, reply: Reply): void {
  response.writeHead(reply.status, { "content-type": "application/json" });
  response.end(reply.body ? JSON.stringify(reply.body) : reply.text);
}

async function control(
  state: MockState,
  key: string,
  request: IncomingMessage,
): Promise<Reply> {
  const route = CONTROL_ROUTES.get(key);
  if (!route) return NOT_FOUND;
  try {
    return route(state, await text(request));
  } catch {
    return BAD_REQUEST;
  }
}

/** Starts a mock Antelope Cloud API. */
export async function startMockCloud(
  options: MockCloudOptions = {},
): Promise<MockCloud> {
  const state: MockState = { health: DEFAULT_HEALTH, requests: [] };
  const server = createServer((request, response) => {
    const path = requestPath(request);
    const key = `${request.method ?? "GET"} ${path}`;
    if (path.startsWith(CONTROL_PREFIX)) {
      void control(state, key, request).then((reply) => send(response, reply));
      return;
    }
    state.requests.push(key);
    const route = CLOUD_ROUTES.get(key);
    const reply = route ? route(state) : NOT_FOUND;
    if (reply) send(response, reply);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve);
  });
  const bound = server.address();
  if (!isNetworkAddress(bound)) {
    throw new Error("The mock cloud has no address");
  }
  let closing: Promise<void> | undefined;
  return {
    origin: `http://${bound.address}:${bound.port}`,
    get requests() {
      return [...state.requests];
    },
    setHealth(answer) {
      state.health = answer;
    },
    reset() {
      resetState(state);
    },
    close() {
      closing ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
