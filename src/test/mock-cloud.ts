import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import {
  cloudReply,
  controlSchemas,
  DEFAULT_HEALTH,
  DEFAULT_PROJECTS,
  DEVICE_INTERVAL_S,
  type DeviceDecision,
  type HealthAnswer,
  hold,
  type MockLatency,
  type MockProject,
  type MockRequest,
  type MockState,
  NO_LATENCY,
  type Reply,
  type RequestFailure,
  untilReleased,
} from "./mock-cloud-api";
import { holdCreation, holdProjectCreations } from "./mock-cloud-projects";
import { defaultNetwork } from "./mock-cloud-services";
import {
  createResourcesState,
  type MockResources,
  RESOURCE_CONTROL_ROUTES,
  resourceControls,
} from "./mock-cloud-resources";
import {
  MANAGED_CONTROL_ROUTES,
  MOCK_MANAGED_PROJECT_ID,
  MOCK_MANAGED_TOKEN,
} from "./mock-cloud-managed";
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
import {
  ENVIRONMENT_CONTROLS,
  type MockEnvironmentInput,
  setEnvironments,
} from "./mock-cloud-environment-controls";
import type {
  DockerfileAnswers,
  MockService,
  MockServiceNetwork,
} from "./mock-cloud-service-settings";
import {
  type MockServiceVolume,
  VOLUME_CONTROL_ROUTES,
} from "./mock-cloud-volumes";
import {
  cloudProjects,
  DEFAULT_GRANTED_REPOSITORIES,
  environmentDetail,
  projectOf,
  pushBranch,
} from "./mock-cloud-environments";

export type {
  DeviceDecision,
  HealthAnswer,
  MockLatency,
  MockProject,
  RequestFailure,
} from "./mock-cloud-api";
export type { MockEnvironmentInput } from "./mock-cloud-environment-controls";
export type { MockServiceVolume } from "./mock-cloud-volumes";
export type {
  DockerfileAnswers,
  MockService,
  MockServiceNetwork,
} from "./mock-cloud-service-settings";

/**
 * A local stand-in for the AntelopeJS Cloud API: the health route, the device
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
 * values and `POST /__mock/variables` replaces them, `GET /__mock/volumes`
 * answers the volume each service mounts, `POST /__mock/environments` takes
 * `{ projectId, environments }`, `POST /__mock/plan` takes
 * `{ environmentsPerProject }`, `POST /__mock/github` takes
 * `{ repositories }`, `POST /__mock/fail-next-build` calls
 * {@link MockCloud.failNextBuild}, `POST /__mock/push` takes
 * `{ branch, commit }` for {@link MockCloud.push}, `POST /__mock/deployments/*` drive
 * {@link MockCloud.deployments}, and `POST /__mock/reset` calls
 * {@link MockCloud.reset}. Those calls are not recorded.
 */
export interface MockCloud extends MockResources {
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
  /**
   * Sets the projects of the workspace. Their environments build
   * `env/<name>`, `production` is protected, and their services build from
   * `acme/acme-shop`.
   */
  setProjects(projects: MockProject[]): void;
  /** Refuses every token issued so far with a 401. */
  revokeTokens(): void;
  /** Limits the token of a development environment to another project: it answers 403 on the one it had. */
  limitManagedToken(projectId: string): void;
  /** Holds back the answers that `latency` names from now on. */
  setLatency(latency: Partial<MockLatency>): void;
  /** Answers the next `times` token trades with a 429 `slow_down`. */
  slowDown(times: number): void;
  /** Answers the next device code alone with a polling interval of `seconds`. */
  setNextDeviceInterval(seconds: number): void;
  /** The deployments and logs it serves, and their controls. */
  readonly deployments: MockDeployments;
  /**
   * Sets the durable environments of a project, and replaces their
   * deployments with what each serves and targets.
   */
  setEnvironments(
    projectId: string,
    environments: MockEnvironmentInput[],
  ): void;
  /**
   * Sets how many durable environments a project may hold, `null` for no
   * limit: a creation past it answers 409 `environments_per_project`.
   */
  setEnvironmentAllowance(count: number | null): void;
  /** Sets the repositories the workspace's GitHub installation grants, as `owner/name`. */
  grantRepositories(repositories: string[]): void;
  /** Makes the build of the next promotion or push fail: the environment keeps serving what it served. */
  failNextBuild(): void;
  /**
   * Stands in for GitHub's push webhook: deploys `commit` on every
   * environment that tracks `branch`, as a push of it to the repository does.
   */
  push(branch: string, commit: string): void;
  /**
   * Acts on each of the next `count` Cloud API requests, then answers it 502:
   * answers lost on their way back. With `when`, only the requests it says
   * yes to, given their `"METHOD /path"`, count and lose their answer.
   */
  loseAnswers(count: number, when?: (request: string) => boolean): void;
  /**
   * Holds back the answers to the Cloud API requests that `when` says yes
   * to, given their `"METHOD /path"`, once it decided them, until the
   * function it returns releases them all.
   */
  holdAnswers(when: (request: string) => boolean): () => void;
  /**
   * Holds back the Cloud API requests that `when` says yes to, given their
   * `"METHOD /path"`, unacted on, until the function it returns releases
   * them all.
   */
  holdRequests(when: (request: string) => boolean): () => void;
  /**
   * Holds each project creation it receives, unacted on, until the function
   * it returns releases them all.
   */
  holdProjectCreations(): () => void;
  /**
   * Answers each request `failure` says yes to with its status and error
   * code, without acting on it; `null` lifts it. `reset` lifts it too.
   */
  failRequests(failure: RequestFailure | null): void;
  /** The environments of a project, as the mock holds them now. */
  environmentsOf(projectId: string): EnvironmentDetail[];
  /** The repository a project links, `null` for none. */
  linkedRepository(projectId: string): string | null;
  /**
   * Each service of a project's environments, in order, with the repository
   * it builds from: `null` for none.
   */
  servicesOf(projectId: string): MockService[];
  /** How each service of a project's environments is reached, in order. */
  networkOf(projectId: string): MockServiceNetwork[];
  /** The volume each service of a project's environments mounts, in order: `null` for none. */
  volumesOf(projectId: string): MockServiceVolume[];
  /**
   * Refuses every volume attached to a service with this error code, as
   * AntelopeJS Cloud does past the plan's volume limits; `null` accepts them
   * again.
   */
  refuseVolumes(code: string | null): void;
  /**
   * Refuses every opening of a service to the internet with this error code,
   * as AntelopeJS Cloud does for an address another service holds; `null`
   * accepts them again.
   */
  refuseExposure(code: string | null): void;
  /**
   * Sets how the settings of a service answer what builds it: its Dockerfile
   * (`named`, the default), settings without that field (`omitted`), or a
   * refusal of the read (`refused`).
   */
  answerDockerfiles(answers: DockerfileAnswers): void;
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
const PROJECT_CREATION = "POST /api/cloud/projects/";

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

function initialState(origin: string): MockState {
  return {
    origin,
    health: DEFAULT_HEALTH,
    requests: [],
    devices: new Map(),
    tokens: [],
    acceptedTokens: new Set([MOCK_MANAGED_TOKEN]),
    projects: cloudProjects(DEFAULT_PROJECTS),
    latency: NO_LATENCY,
    slowDowns: 0,
    nextDeviceIntervalS: DEVICE_INTERVAL_S,
    resources: createResourcesState(),
    variables: defaultVariables(),
    deployments: createDeploymentState(),
    lostAnswers: { count: 0, when: () => true },
    heldAnswers: undefined,
    heldRequests: undefined,
    heldCreations: undefined,
    heldSlugs: [],
    keyedCreations: new Map(),
    environmentsPerProject: null,
    grantedRepositories: [...DEFAULT_GRANTED_REPOSITORIES],
    network: defaultNetwork(),
    managedProjectId: MOCK_MANAGED_PROJECT_ID,
    failure: null,
  };
}

function resetState(state: MockState): void {
  deploymentControls(state).dropStreams();
  Object.assign(state, initialState(state.origin));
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
      state.projects = cloudProjects(
        controlSchemas.projects.parse(JSON.parse(body)).projects,
      );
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
  ...VOLUME_CONTROL_ROUTES,
  ...RESOURCE_CONTROL_ROUTES,
  ...MANAGED_CONTROL_ROUTES,
  [
    `POST ${CONTROL_PREFIX}reset`,
    (state) => {
      resetState(state);
      return NO_CONTENT;
    },
  ],
  ...ENVIRONMENT_CONTROLS.map(
    ([name, route]): [string, (state: MockState, body: string) => Reply] => [
      `POST ${CONTROL_PREFIX}${name}`,
      route,
    ],
  ),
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
  const routed: MockRequest = {
    path: url.pathname,
    query: url.searchParams,
    body: await text(request),
    authorization: request.headers.authorization,
    lastEventId: request.headersDistinct["last-event-id"]?.[0],
    idempotencyKey: request.headersDistinct["idempotency-key"]?.[0],
  };
  const key = `${request.method} ${url.pathname}`;
  try {
    await untilReleased(state.heldRequests, key);
    if (key === PROJECT_CREATION) {
      const inProgress = await holdCreation(state, routed);
      if (inProgress) return inProgress;
    }
    const reply = cloudReply(state, request.method ?? "GET", routed);
    await untilReleased(state.heldAnswers, key);
    return reply;
  } catch {
    return BAD_REQUEST;
  }
}

function environmentMethods(
  state: MockState,
): Pick<
  MockCloud,
  | "setEnvironments"
  | "setEnvironmentAllowance"
  | "grantRepositories"
  | "failNextBuild"
  | "push"
  | "loseAnswers"
  | "holdAnswers"
  | "holdRequests"
  | "holdProjectCreations"
  | "failRequests"
  | "environmentsOf"
  | "linkedRepository"
  | "servicesOf"
  | "networkOf"
  | "refuseExposure"
  | "answerDockerfiles"
  | "volumesOf"
  | "refuseVolumes"
> {
  return {
    setEnvironments(projectId, environments) {
      setEnvironments(state, projectId, environments);
    },
    setEnvironmentAllowance(count) {
      state.environmentsPerProject = count;
    },
    grantRepositories(repositories) {
      state.grantedRepositories = repositories;
    },
    failNextBuild() {
      state.deployments.failNextBuild = true;
    },
    push(branch, commit) {
      pushBranch(state, branch, commit);
    },
    loseAnswers(count, when = () => true) {
      state.lostAnswers = { count, when };
    },
    holdAnswers: (when) => hold(state, "heldAnswers", when),
    holdRequests: (when) => hold(state, "heldRequests", when),
    holdProjectCreations() {
      return holdProjectCreations(state);
    },
    failRequests(failure) {
      state.failure = failure;
    },
    environmentsOf(projectId) {
      return (projectOf(state, projectId)?.environments ?? []).map(
        (environment) => environmentDetail(state.deployments, environment),
      );
    },
    linkedRepository(projectId) {
      return projectOf(state, projectId)?.repository ?? null;
    },
    servicesOf(projectId) {
      return (projectOf(state, projectId)?.environments ?? []).flatMap(
        ({ name, services }) =>
          services.map((service) => ({
            environment: name,
            service: service.name,
            repository: service.repository,
            dockerfilePath: service.dockerfilePath ?? null,
          })),
      );
    },
    networkOf(projectId) {
      return (projectOf(state, projectId)?.environments ?? []).flatMap(
        ({ name, services }) =>
          services.map((service) => ({
            environment: name,
            service: service.name,
            port: state.network.ports.get(service.id) ?? null,
            isPublic: state.network.open.has(service.id),
          })),
      );
    },
    refuseExposure(code) {
      state.network.exposureRefusal = code;
    },
    volumesOf(projectId) {
      return (projectOf(state, projectId)?.environments ?? []).flatMap(
        ({ name, services }) =>
          services.map((service) => ({
            environment: name,
            service: service.name,
            volume: state.network.volumes.get(service.id) ?? null,
          })),
      );
    },
    refuseVolumes(code) {
      state.network.volumeRefusal = code;
    },
    answerDockerfiles(answers) {
      state.network.dockerfileAnswers = answers;
    },
  };
}

/** Starts a mock AntelopeJS Cloud API. */
export async function startMockCloud(
  options: MockCloudOptions = {},
): Promise<MockCloud> {
  const state = initialState("");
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
      state.projects = cloudProjects(projects);
    },
    revokeTokens() {
      state.acceptedTokens.clear();
    },
    limitManagedToken(projectId) {
      state.managedProjectId = projectId;
    },
    setLatency(latency) {
      state.latency = { ...state.latency, ...latency };
    },
    slowDown(times) {
      state.slowDowns = times;
    },
    setNextDeviceInterval(seconds) {
      state.nextDeviceIntervalS = seconds;
    },
    ...resourceControls(state),
    deployments: deploymentControls(state),
    ...environmentMethods(state),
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
