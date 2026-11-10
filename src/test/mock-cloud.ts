import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

/** How the mock answers `GET /api/cloud/health`. */
export type HealthAnswer =
  | { kind: "ok"; revision: string | null }
  | { kind: "error"; status: number };

/** A local stand-in for the Antelope Cloud API. */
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
  body: object;
}

/** The health answer of a mock that nobody configured. */
export const DEFAULT_HEALTH: HealthAnswer = {
  kind: "ok",
  revision: "mock-revision",
};

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };

const ROUTES = new Map<string, (state: MockState) => Reply>([
  ["GET /api/cloud/health", ({ health }) => healthReply(health)],
]);

function healthReply(health: HealthAnswer): Reply {
  if (health.kind === "error") {
    return { status: health.status, body: { error: "unavailable" } };
  }
  return { status: 200, body: { status: "ok", revision: health.revision } };
}

function requestKey(request: IncomingMessage): string {
  const { pathname } = new URL(request.url ?? "/", "http://mock.invalid");
  return `${request.method ?? "GET"} ${pathname}`;
}

function isNetworkAddress(
  address: ReturnType<Server["address"]>,
): address is AddressInfo {
  return typeof address === "object" && address !== null;
}

function send(response: ServerResponse, reply: Reply): void {
  response.writeHead(reply.status, { "content-type": "application/json" });
  response.end(JSON.stringify(reply.body));
}

/** Starts a mock Antelope Cloud API. */
export async function startMockCloud(
  options: MockCloudOptions = {},
): Promise<MockCloud> {
  const state: MockState = { health: DEFAULT_HEALTH, requests: [] };
  const server = createServer((request, response) => {
    const key = requestKey(request);
    state.requests.push(key);
    send(response, ROUTES.get(key)?.(state) ?? NOT_FOUND);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve);
  });
  const bound = server.address();
  if (!isNetworkAddress(bound))
    throw new Error("The mock cloud has no address");
  const { address, port } = bound;
  let closing: Promise<void> | undefined;
  return {
    origin: `http://${address}:${port}`,
    get requests() {
      return [...state.requests];
    },
    setHealth(answer) {
      state.health = answer;
    },
    reset() {
      state.health = DEFAULT_HEALTH;
      state.requests = [];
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
