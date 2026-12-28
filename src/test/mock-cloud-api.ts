import type { EnvironmentResource } from "@antelopejs/cloud-sdk";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  RESOURCE_ROUTES,
  type ResourceRoute,
  type ResourcesState,
  resourceControlSchemas,
} from "./mock-cloud-resources";
import { type VariablesState, variableRoutes } from "./mock-cloud-variables";
import {
  DEPLOYMENT_ROUTES,
  type SignedInRoute,
} from "./mock-cloud-deployment-routes";
import type { MockDeploymentState } from "./mock-cloud-deployments";
import type { MockEvent } from "./mock-cloud-feed";
import {
  type AnsweringRoute,
  type CloudProject,
  ENVIRONMENT_ROUTES,
} from "./mock-cloud-environments";
import { BUILD_LOG_ROUTES } from "./mock-cloud-build-logs";
import { PROJECT_ROUTES } from "./mock-cloud-projects";
import {
  MANAGED_FORBIDDEN,
  MOCK_MANAGED_TOKEN,
  managedReaches,
} from "./mock-cloud-managed";
import {
  SERVICE_CREATION_ROUTES,
  serviceHost,
  SETTINGS_ROUTES,
} from "./mock-cloud-service-settings";
import { type NetworkState, SERVICE_ROUTES } from "./mock-cloud-services";
import { VOLUME_ROUTES } from "./mock-cloud-volumes";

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

const mockProjectSchema = z.object({
  id: z.string(),
  slug: z.string(),
  status: z.string(),
  region: z.string(),
  environments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      services: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          status: z.string(),
          primaryHost: z.string().nullable(),
          deployment: z.null(),
        }),
      ),
    }),
  ),
});

/**
 * A project of the mock's workspace, as `GET /api/cloud/projects/{id}`
 * answers it and as `POST /__mock/projects` takes it.
 */
export type MockProject = z.infer<typeof mockProjectSchema>;

const DEVICE_DECISIONS = ["approve", "deny", "expire"] as const;

/** What happens to the last device code: approved, denied, or expired. */
export type DeviceDecision = (typeof DEVICE_DECISIONS)[number];

/**
 * How many milliseconds the mock holds back the answer of
 * `POST /api/cloud/cli/device` (`device`) and the answer that hands out an
 * access token (`token`), once it decided them.
 */
export interface MockLatency {
  device: number;
  token: number;
}

/** The bodies the control routes take. */
export const controlSchemas = {
  health: healthAnswerSchema,
  device: z.object({ decision: z.enum(DEVICE_DECISIONS) }),
  projects: z.object({ projects: z.array(mockProjectSchema) }),
  slowDown: z.object({ times: z.number().int().min(1) }),
  ...resourceControlSchemas,
};

/** What became of a device code the mock issued. */
interface MockDevice {
  decision: DeviceDecision | "pending";
  redeemed: boolean;
}

/** What a test holds back: the requests `when` accepts, until `released` settles. */
interface Held {
  readonly when: (request: string) => boolean;
  readonly released: Promise<void>;
}

/** Everything the mock remembers between requests. */
export interface MockState {
  origin: string;
  health: HealthAnswer;
  requests: string[];
  /** Each device code issued, in order, and what became of it. */
  devices: Map<string, MockDevice>;
  tokens: string[];
  acceptedTokens: Set<string>;
  /** The workspace's projects and their environments, the only record of them. */
  projects: CloudProject[];
  latency: MockLatency;
  /** How many of the next token trades answer `slow_down`. */
  slowDowns: number;
  /** The polling interval the next device code answers, in seconds. */
  nextDeviceIntervalS: number;
  resources: ResourcesState;
  variables: VariablesState;
  /** Every deployment of the environments, which decide what each serves and targets. */
  deployments: MockDeploymentState;
  /** How many of the next Cloud API requests that `when` accepts lose their answer once the mock acted on them, and how. */
  lostAnswers: {
    count: number;
    when: (request: string) => boolean;
    as: LostAnswer;
  };
  /** The answers held back once decided, by the `"METHOD /path"` they answer, until `released` settles. */
  heldAnswers: Held | undefined;
  /** The requests held back unacted on, by their `"METHOD /path"`, until `released` settles. */
  heldRequests: Held | undefined;
  /** Settles when held project creations go on, `undefined` while none are held. */
  heldCreations: Promise<void> | undefined;
  /** The slug of each held project creation. */
  heldSlugs: string[];
  /** What each member's `Idempotency-Key` created, by `<authorization> <key>`. */
  keyedCreations: Map<string, KeyedCreation>;
  /** How many environments a project may hold; `null` for no limit. */
  environmentsPerProject: number | null;
  /** The repositories the workspace's GitHub installation grants, as `owner/name`. */
  grantedRepositories: string[];
  /** The port of each service, and the ones open to the internet. */
  network: NetworkState;
  /** The one project the managed token reaches. */
  managedProjectId: string;
  /** The requests that answer an error instead of acting, `null` for none. */
  failure: RequestFailure | null;
}

/**
 * Requests the mock refuses without acting on them: each one `when` says
 * yes to, given its `"METHOD /path"` and the requests received before it,
 * answers `status` with the error `code`, or without one for `null`.
 */
export interface RequestFailure {
  readonly when: (request: string, earlier: readonly string[]) => boolean;
  readonly status: number;
  readonly code: string | null;
}

/** A project creation sent with an `Idempotency-Key`. */
export interface KeyedCreation {
  /** The request's `slug`, `region`, `repository` and `branch`, as JSON. */
  readonly request: string;
  readonly projectId: string;
  readonly answer: object;
}

/** How an answer is lost on its way back: a gateway answers 502 in its place, or the connection drops. */
export type LostAnswer = "bad_gateway" | "dropped";

/** What a route answers. */
export interface Reply {
  status: number;
  body?: object;
  /** Sent verbatim instead of `body`. */
  text?: string;
  /** Response headers besides the content type. */
  headers?: Record<string, string>;
  /** How many milliseconds the mock waits before it sends the answer. */
  delayMs?: number;
  /** Sent as server-sent events until they end or the client leaves, which aborts `signal`. */
  events?: (signal: AbortSignal) => AsyncIterable<MockEvent>;
  /** Closes the connection instead of answering. */
  isDropped?: boolean;
}

/** A request as the cloud routes read it. */
export interface MockRequest {
  path: string;
  query: URLSearchParams;
  body: string;
  authorization: string | undefined;
  lastEventId: string | undefined;
  idempotencyKey: string | undefined;
}

/** The health answer of a mock that nobody configured. */
export const DEFAULT_HEALTH: HealthAnswer = {
  kind: "ok",
  revision: "mock-revision",
};

/** The workspace every token the mock issues is for. */
export const MOCK_WORKSPACE = { id: "ws-acme", name: "Acme" };

/** The user code of every device sign-in. */
export const MOCK_USER_CODE = "MOCK-CODE";

/** The latency of a mock that nobody configured: none. */
export const NO_LATENCY: MockLatency = { device: 0, token: 0 };

/** The projects of a mock that nobody configured. */
export const DEFAULT_PROJECTS: MockProject[] = [
  {
    id: "prj-acme-shop",
    slug: "acme-shop",
    status: "active",
    region: "eu-central",
    environments: [
      {
        id: "env-preview",
        name: "preview",
        services: [
          {
            id: "svc-preview-web",
            name: "web",
            status: "running",
            primaryHost: null,
            deployment: null,
          },
        ],
      },
      {
        id: "env-production",
        name: "production",
        services: [
          {
            id: "svc-production-web",
            name: "web",
            status: "running",
            primaryHost: null,
            deployment: null,
          },
          {
            id: "svc-production-worker",
            name: "worker",
            status: "running",
            primaryHost: null,
            deployment: null,
          },
        ],
      },
    ],
  },
];

const DEVICE_EXPIRES_IN_S = 900;

/** The polling interval a device code answers unless a test asks for another. */
export const DEVICE_INTERVAL_S = 1;
const BEARER = "Bearer ";

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const UNAUTHORIZED: Reply = { status: 401, body: { error: "unauthorized" } };
const SLOW_DOWN: Reply = { status: 429, body: { error: "slow_down" } };

const tokenRequestSchema = z.object({ device_code: z.string() });

const DEVICE_REFUSALS = new Map<MockDevice["decision"], string>([
  ["pending", "authorization_pending"],
  ["deny", "access_denied"],
  ["expire", "expired_token"],
]);

function refusal(error: string): Reply {
  return { status: 400, body: { error } };
}

function healthReply(health: HealthAnswer): Reply | null {
  if (health.kind === "silent") return null;
  if (health.kind === "body") return { status: 200, text: health.body };
  if (health.kind === "error") {
    return { status: health.status, body: { error: "unavailable" } };
  }
  return { status: 200, body: { status: "ok", revision: health.revision } };
}

function deviceReply(state: MockState): Reply {
  const code = `mock-device-${randomUUID()}`;
  state.devices.set(code, { decision: "pending", redeemed: false });
  const verificationUri = `${state.origin}/cloud/device`;
  const interval = state.nextDeviceIntervalS;
  state.nextDeviceIntervalS = DEVICE_INTERVAL_S;
  return {
    status: 200,
    delayMs: state.latency.device,
    body: {
      device_code: code,
      user_code: MOCK_USER_CODE,
      verification_uri: verificationUri,
      verification_uri_complete: `${verificationUri}?user_code=${MOCK_USER_CODE}`,
      expires_in: DEVICE_EXPIRES_IN_S,
      interval,
    },
  };
}

function tokenReply(state: MockState, body: string): Reply {
  if (state.slowDowns > 0) {
    state.slowDowns -= 1;
    return SLOW_DOWN;
  }
  const request = tokenRequestSchema.safeParse(JSON.parse(body));
  const device = request.success
    ? state.devices.get(request.data.device_code)
    : undefined;
  if (!device || device.redeemed) return refusal("invalid_grant");
  const refused = DEVICE_REFUSALS.get(device.decision);
  if (refused) return refusal(refused);
  device.redeemed = true;
  const token = `mock-token-${randomUUID()}`;
  state.tokens.push(token);
  state.acceptedTokens.add(token);
  return {
    status: 200,
    delayMs: state.latency.token,
    body: {
      access_token: token,
      token_type: "Bearer",
      workspace_id: MOCK_WORKSPACE.id,
      workspace_name: MOCK_WORKSPACE.name,
    },
  };
}

function signedIn(
  state: MockState,
  request: MockRequest,
  answer: () => Reply,
): Reply {
  const token = request.authorization?.startsWith(BEARER)
    ? request.authorization.slice(BEARER.length)
    : undefined;
  if (!token || !state.acceptedTokens.has(token)) return UNAUTHORIZED;
  if (
    token === MOCK_MANAGED_TOKEN &&
    !managedReaches(state.managedProjectId, request.path)
  ) {
    return MANAGED_FORBIDDEN;
  }
  return answer();
}

function projectReply(state: MockState, projectId: string): Reply {
  const project = state.projects.find(({ id }) => id === projectId);
  if (!project) return NOT_FOUND;
  const { id, slug, region } = project;
  const { desired } = state.deployments;
  const environments: MockProject["environments"] = project.environments.map(
    (environment) => ({
      id: environment.id,
      name: environment.name,
      services: environment.services.map((service) => ({
        id: service.id,
        name: service.name,
        status: desired.has(service.id) ? "running" : "pending",
        primaryHost: serviceHost(state, project, environment, service),
        deployment: null,
      })),
    }),
  );
  return { status: 200, body: { id, slug, region, environments } };
}

/** A route of the mock Cloud API: its method, its path, and its answer. */
export interface CloudRoute {
  method: string;
  path: RegExp;
  answer(state: MockState, request: MockRequest, path: string[]): Reply | null;
}

function attachDatabases(
  state: MockState,
  projectId: string,
  environmentId: string,
  created: readonly EnvironmentResource[],
): void {
  const project = state.projects.find(({ id }) => id === projectId);
  if (!project) return;
  project.environments = project.environments.map((environment) =>
    environment.id === environmentId
      ? {
          ...environment,
          services: [
            ...environment.services,
            ...created.map(({ serviceId, name, appName }) => ({
              id: serviceId,
              name,
              appName,
              repository: null,
              managed: true,
            })),
          ],
        }
      : environment,
  );
}

function resourceRoute(route: ResourceRoute): CloudRoute {
  return {
    method: route.method,
    path: route.path,
    answer: (state, request, [projectId, environmentId]) =>
      signedIn(state, request, () => {
        const environment = state.projects
          .find(({ id }) => id === projectId)
          ?.environments.find(({ id }) => id === environmentId);
        if (!environment) return NOT_FOUND;
        const { id, name, services } = environment;
        return route.answer(
          state.resources,
          {
            id,
            name,
            services: services.filter(({ managed }) => managed !== true).length,
            attach(created) {
              attachDatabases(state, projectId, id, created);
            },
          },
          request.body,
        );
      }),
  };
}

const CLOUD_ROUTES: CloudRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/health$/,
    answer: ({ health }) => healthReply(health),
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/cli\/device$/,
    answer: (state) => deviceReply(state),
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/cli\/token$/,
    answer: (state, request) => tokenReply(state, request.body),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/$/,
    answer: (state, request) =>
      signedIn(state, request, () => ({
        status: 200,
        body: {
          projects: state.projects.map(({ id, slug, status }) => ({
            id,
            slug,
            status,
          })),
        },
      })),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)$/,
    answer: (state, request, [projectId]) =>
      signedIn(state, request, () => projectReply(state, projectId)),
  },
  ...RESOURCE_ROUTES.map(resourceRoute),
  ...variableRoutes(signedIn),
  ...[...PROJECT_ROUTES, ...ENVIRONMENT_ROUTES, ...SERVICE_CREATION_ROUTES].map(
    ({ method, path, answer }: AnsweringRoute): CloudRoute => ({
      method,
      path,
      answer: (state, request, match) =>
        signedIn(state, request, () => answer(state, request, match)),
    }),
  ),
];

function signedInRoute(route: SignedInRoute): CloudRoute {
  return {
    ...route,
    answer: (state, request, path) =>
      signedIn(state, request, () => route.answer(state, request, path)),
  };
}

const ROUTES = [
  ...CLOUD_ROUTES,
  ...[
    ...DEPLOYMENT_ROUTES,
    ...BUILD_LOG_ROUTES,
    ...SERVICE_ROUTES,
    ...SETTINGS_ROUTES,
    ...VOLUME_ROUTES,
  ].map(signedInRoute),
];

function routeReply(
  state: MockState,
  method: string,
  request: MockRequest,
): Reply | null {
  for (const route of ROUTES) {
    const match = route.method === method && route.path.exec(request.path);
    if (match) return route.answer(state, request, match.slice(1));
  }
  return NOT_FOUND;
}

const LOST_ANSWERS: Record<LostAnswer, Reply> = {
  bad_gateway: { status: 502, body: { error: "bad_gateway" } },
  dropped: { status: 502, isDropped: true },
};

/**
 * How the mock Cloud API answers a request, `null` for no answer at all.
 * An unknown route answers 404. While answers are to be lost, the route acts
 * and the request answers 502 or drops its connection.
 */
export function cloudReply(
  state: MockState,
  method: string,
  request: MockRequest,
): Reply | null {
  const { failure, requests } = state;
  if (failure?.when(`${method} ${request.path}`, requests.slice(0, -1))) {
    return failure.code === null
      ? { status: failure.status, body: { error: "unavailable" } }
      : { status: failure.status, text: JSON.stringify(failure.code) };
  }
  const reply = routeReply(state, method, request);
  const { count, when, as } = state.lostAnswers;
  if (count === 0 || !when(`${method} ${request.path}`)) return reply;
  state.lostAnswers = { count: count - 1, when, as };
  return LOST_ANSWERS[as];
}

/** Waits until `held` lets `request` go on, given as its `"METHOD /path"`. */
export async function untilReleased(
  held: Held | undefined,
  request: string,
): Promise<void> {
  if (held?.when(request)) await held.released;
}

/**
 * Holds back what `when` accepts, answers once decided or requests before the
 * mock acts on them, until the function it returns releases them.
 */
export function hold(
  state: MockState,
  what: "heldAnswers" | "heldRequests",
  when: (request: string) => boolean,
): () => void {
  let settle: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    settle = resolve;
  });
  state[what] = { when, released };
  return () => {
    state[what] = undefined;
    settle();
  };
}
