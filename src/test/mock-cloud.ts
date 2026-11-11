import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import {
  cloudReply,
  controlSchemas,
  DEFAULT_HEALTH,
  DEFAULT_PROJECTS,
  type DeviceDecision,
  type HealthAnswer,
  type MockLatency,
  type MockProject,
  type MockState,
  NO_LATENCY,
  type Reply,
} from "./mock-cloud-api";
import {
  createResourcesState,
  type ResourcesState,
} from "./mock-cloud-resources";
import {
  defaultVariables,
  type MockVariable,
  VARIABLE_CONTROL_ROUTES,
} from "./mock-cloud-variables";
import {
  createDeploymentState,
  DEPLOYMENT_CONTROLS,
  deploymentControls,
  type MockDeployments,
} from "./mock-cloud-deployments";
import type { MockEvent } from "./mock-cloud-feed";

export type {
  DeviceDecision,
  HealthAnswer,
  MockLatency,
  MockProject,
} from "./mock-cloud-api";

/**
 * A local stand-in for the Antelope Cloud API: the health route, the device
 * sign-in (`POST /api/cloud/cli/device`, `POST /api/cloud/cli/token`), and
 * the projects of one workspace, read with a token it issued.
 *
 * Another process drives it over HTTP below `/__mock/`:
 * `GET /__mock/requests` answers `{ requests }`, `POST /__mock/health` takes a
 * {@link HealthAnswer}, `POST /__mock/device` takes `{ decision }` for the
 * last device code, `POST /__mock/projects` takes `{ projects }`,
 * `POST /__mock/slow-down` takes `{ times }`, `POST /__mock/revoke` calls
 * {@link MockCloud.revokeTokens}, `POST /__mock/resources` takes
 * `{ environmentId, resources }`, `POST /__mock/tier` takes `{ tier }`,
 * `POST /__mock/catalog` takes `{ entries }`, `POST /__mock/apply-busy`
 * takes `{ busy }`, `GET /__mock/variables` answers the variables with their
 * values and `POST /__mock/variables` replaces them, `POST /__mock/reset`
 * calls {@link MockCloud.reset}, and `POST /__mock/deployments/*` drive
 * {@link MockCloud.deployments}. Those calls are not recorded.
 */
export interface MockCloud {
  /** Its base URL, such as `http://127.0.0.1:5198`. */
  readonly origin: string;
  /** Every request it received, in order, as `"METHOD /path"`. */
  readonly requests: readonly string[];
  /** Every device code it issued, in order. */
  readonly deviceCodes: readonly string[];
  /** Every access token it issued, in order. */
  readonly tokens: readonly string[];
  /** Every variable its services hold, with its value, secrets included. */
  readonly variables: readonly MockVariable[];
  /** Sets how the health route answers from now on. */
  setHealth(answer: HealthAnswer): void;
  /**
   * Decides the last device code: the next trade of it answers a token
   * (`approve`), `access_denied` (`deny`) or `expired_token` (`expire`).
   *
   * @throws When no device code was issued.
   */
  decideDevice(decision: DeviceDecision): void;
  /** Sets the projects of the workspace. */
  setProjects(projects: MockProject[]): void;
  /** Refuses every token issued so far with a 401. */
  revokeTokens(): void;
  /** Holds back the answers that `latency` names from now on. */
  setLatency(latency: Partial<MockLatency>): void;
  /** Answers the next `times` token trades with a 429 `slow_down`. */
  slowDown(times: number): void;
  /** Sets the databases an environment runs, by environment id. */
  setEnvironmentResources(
    environmentId: string,
    resources: EnvironmentResource[],
  ): void;
  /** Sets the tier of the workspace's plan: `free` refuses what the Free plan refuses. */
  setTier(tier: ResourcesState["tier"]): void;
  /** Replaces the catalog of modules that need a database. */
  setCatalog(entries: ResourcesState["catalog"]): void;
  /** Makes the apply answer 503, as when another apply holds the lock. */
  setApplyBusy(busy: boolean): void;
  /** The deployments, environments and logs it serves, and their controls. */
  readonly deployments: MockDeployments;
  /**
   * Forgets the recorded requests, the codes and tokens it issued, and
   * answers as it did at start.
   */
  reset(): void;
  /** Stops listening and drops open connections. Calling it again does nothing. */
  close(): Promise<void>;
}

/** Where the mock listens. An unset port takes a free one. */
export interface MockCloudOptions {
  host?: string;
  port?: number;
}

/** The path below which the mock takes orders instead of acting as the cloud. */
const CONTROL_PREFIX = "/__mock/";

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const NO_CONTENT: Reply = { status: 204 };
const BAD_REQUEST: Reply = { status: 400, body: { error: "bad_request" } };
const NO_DEVICE: Reply = { status: 409, body: { error: "no_device" } };

function decideDevice(state: MockState, decision: DeviceDecision): boolean {
  const codes = [...state.devices.keys()];
  const last = state.devices.get(codes[codes.length - 1]);
  if (!last) return false;
  last.decision = decision;
  return true;
}

function resetState(state: MockState): void {
  state.health = DEFAULT_HEALTH;
  state.requests = [];
  state.devices = new Map();
  state.tokens = [];
  state.acceptedTokens = new Set();
  state.projects = DEFAULT_PROJECTS;
  state.latency = NO_LATENCY;
  state.slowDowns = 0;
  state.resources = createResourcesState();
  state.variables = defaultVariables();
  deploymentControls(state).dropStreams();
  state.deployments = createDeploymentState();
}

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
      state.health = controlSchemas.health.parse(JSON.parse(body));
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}device`,
    (state, body) => {
      const { decision } = controlSchemas.device.parse(JSON.parse(body));
      return decideDevice(state, decision) ? NO_CONTENT : NO_DEVICE;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}projects`,
    (state, body) => {
      state.projects = controlSchemas.projects.parse(JSON.parse(body)).projects;
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}slow-down`,
    (state, body) => {
      state.slowDowns = controlSchemas.slowDown.parse(JSON.parse(body)).times;
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}revoke`,
    (state) => {
      state.acceptedTokens.clear();
      return NO_CONTENT;
    },
  ],
  ...VARIABLE_CONTROL_ROUTES,
  [
    `POST ${CONTROL_PREFIX}resources`,
    (state, body) => {
      const { environmentId, resources } = controlSchemas.resources.parse(
        JSON.parse(body),
      );
      state.resources.resources.set(environmentId, resources);
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}tier`,
    (state, body) => {
      state.resources.tier = controlSchemas.tier.parse(JSON.parse(body)).tier;
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}catalog`,
    (state, body) => {
      state.resources.catalog = controlSchemas.catalog.parse(
        JSON.parse(body),
      ).entries;
      return NO_CONTENT;
    },
  ],
  [
    `POST ${CONTROL_PREFIX}apply-busy`,
    (state, body) => {
      state.resources.busy = controlSchemas.busy.parse(JSON.parse(body)).busy;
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

function requestUrl(request: IncomingMessage): URL {
  return new URL(request.url ?? "/", "http://mock.invalid");
}

function isNetworkAddress(
  address: ReturnType<Server["address"]>,
): address is AddressInfo {
  return typeof address === "object" && address !== null;
}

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

async function send(response: ServerResponse, reply: Reply): Promise<void> {
  if (reply.delayMs) await sleep(reply.delayMs);
  if (reply.events) return stream(response, reply.events);
  response.writeHead(reply.status, {
    "content-type": "application/json",
    ...reply.headers,
  });
  response.end(reply.body ? JSON.stringify(reply.body) : reply.text);
}

async function control(
  state: MockState,
  key: string,
  request: IncomingMessage,
): Promise<Reply> {
  const route = CONTROL_ROUTES.get(key) ?? DEPLOYMENT_CONTROLS.get(key);
  if (!route) return NOT_FOUND;
  try {
    return route(state, await text(request));
  } catch {
    return BAD_REQUEST;
  }
}

async function cloud(
  state: MockState,
  url: URL,
  request: IncomingMessage,
): Promise<Reply | null> {
  const body = await text(request);
  try {
    return cloudReply(state, request.method ?? "GET", {
      path: url.pathname,
      query: url.searchParams,
      body,
      authorization: request.headers.authorization,
      lastEventId: request.headersDistinct["last-event-id"]?.[0],
    });
  } catch {
    return BAD_REQUEST;
  }
}

/** Starts a mock Antelope Cloud API. */
export async function startMockCloud(
  options: MockCloudOptions = {},
): Promise<MockCloud> {
  const state: MockState = {
    origin: "",
    health: DEFAULT_HEALTH,
    requests: [],
    devices: new Map(),
    tokens: [],
    acceptedTokens: new Set(),
    projects: DEFAULT_PROJECTS,
    latency: NO_LATENCY,
    slowDowns: 0,
    resources: createResourcesState(),
    variables: defaultVariables(),
    deployments: createDeploymentState(),
  };
  const server = createServer((request, response) => {
    const url = requestUrl(request);
    const path = url.pathname;
    const key = `${request.method ?? "GET"} ${path}`;
    if (path.startsWith(CONTROL_PREFIX)) {
      void control(state, key, request).then((reply) => send(response, reply));
      return;
    }
    state.requests.push(key);
    void cloud(state, url, request).then(async (reply) => {
      if (reply) await send(response, reply);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve);
  });
  const bound = server.address();
  if (!isNetworkAddress(bound)) {
    throw new Error("The mock cloud has no address");
  }
  state.origin = `http://${bound.address}:${bound.port}`;
  let closing: Promise<void> | undefined;
  return {
    origin: state.origin,
    get requests() {
      return [...state.requests];
    },
    get deviceCodes() {
      return [...state.devices.keys()];
    },
    get tokens() {
      return [...state.tokens];
    },
    get variables() {
      return structuredClone(state.variables.variables);
    },
    setHealth(answer) {
      state.health = answer;
    },
    decideDevice(decision) {
      if (!decideDevice(state, decision)) {
        throw new Error("The mock cloud issued no device code");
      }
    },
    setProjects(projects) {
      state.projects = projects;
    },
    revokeTokens() {
      state.acceptedTokens.clear();
    },
    setLatency(latency) {
      state.latency = { ...state.latency, ...latency };
    },
    slowDown(times) {
      state.slowDowns = times;
    },
    setEnvironmentResources(environmentId, resources) {
      state.resources.resources.set(environmentId, resources);
    },
    setTier(tier) {
      state.resources.tier = tier;
    },
    setCatalog(entries) {
      state.resources.catalog = entries;
    },
    setApplyBusy(busy) {
      state.resources.busy = busy;
    },
    deployments: deploymentControls(state),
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
