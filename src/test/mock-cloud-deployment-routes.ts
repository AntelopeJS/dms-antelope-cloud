import type {
  MockProject,
  MockRequest,
  MockState,
  Reply,
} from "./mock-cloud-api";
import {
  BUILDING,
  environmentDeployments,
  feedOf,
  findDeployment,
  type MockDeployment,
  type LaterPages,
  type MockDeploymentState,
  rollServiceBack,
  TERMINAL,
} from "./mock-cloud-deployments";
import type { MockEvent } from "./mock-cloud-feed";

/** The seconds a busy log read asks the reader to wait, in its `Retry-After`. */
const BUSY_RETRY_AFTER_S = 30;

type MockEnvironment = MockProject["environments"][number];

type Revision = MockDeployment["revisions"][number];

/** A route of the mock Cloud API that a signed-in token reaches. */
export interface SignedInRoute {
  method: string;
  path: RegExp;
  answer(state: MockState, request: MockRequest, path: string[]): Reply;
}

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const BUILD_SECONDS = 42;
const DEFAULT_PAGE_SIZE = 20;

const REVISION_STATES = new Map<string, string>([
  ["checking", "pending"],
  ["switching", "pending"],
  ["succeeded", "succeeded"],
  ["failed", "failed"],
  ["cancelled", "failed"],
]);

function projectEnvironments(
  state: MockState,
  projectId: string,
): MockEnvironment[] | undefined {
  return state.projects.find(({ id }) => id === projectId)?.environments;
}

function serviceEnvironment(
  state: MockState,
  serviceId: string,
): MockEnvironment | undefined {
  return state.projects
    .flatMap(({ environments }) => environments)
    .find(({ services }) => services.some(({ id }) => id === serviceId));
}

function environmentDeployment(deployment: MockDeployment | undefined) {
  if (!deployment) return null;
  const { id, number, status, commit, branch, createdAt } = deployment;
  return { id, number, status, commit, branch, createdAt };
}

function environmentState(
  deployments: MockDeploymentState,
  environment: MockEnvironment,
  target: MockDeployment | undefined,
): string {
  if (environment.services.some(({ id }) => deployments.sleeping.has(id))) {
    return "sleep";
  }
  if (target && !TERMINAL.has(target.status)) return "build";
  return deployments.serving.has(environment.id) ? "live" : "failed";
}

function environmentDetail(state: MockState, environment: MockEnvironment) {
  const { deployments } = state;
  const [target] = environmentDeployments(deployments, environment.id);
  const serving = findDeployment(
    deployments,
    deployments.serving.get(environment.id) ?? "",
  );
  return {
    id: environment.id,
    name: environment.name,
    branch: `env/${environment.name}`,
    state: environmentState(deployments, environment, target),
    url: null,
    isProtected: environment.name === "production",
    preview: null,
    serving: environmentDeployment(serving),
    target: environmentDeployment(target),
    services: environment.services.map(({ id, name }) => {
      const running = deployments.desired.get(id) ?? null;
      const shipped = target?.revisions.find((one) => one.serviceId === id);
      return {
        id,
        name,
        servingRevisionId: running,
        targetRevisionId: shipped?.revisionId ?? running,
      };
    }),
  };
}

function revisionSummary(
  deployments: MockDeploymentState,
  deployment: MockDeployment,
  revision: Revision,
) {
  const isDesired =
    deployments.desired.get(revision.serviceId) === revision.revisionId;
  return {
    id: revision.revisionId,
    number: revision.number,
    isDesired,
    canRollback: deployment.status === "succeeded" && !isDesired,
    createdAt: deployment.createdAt,
    origin: "build",
    build: {
      branch: deployment.branch,
      commit: deployment.commit,
      commitMessage: `Deploy #${deployment.number}`,
      durationSeconds: BUILD_SECONDS,
    },
    state: REVISION_STATES.get(deployment.status),
    deploymentId: deployment.id,
  };
}

function history(state: MockState, serviceId: string) {
  const environment = serviceEnvironment(state, serviceId);
  if (!environment) return null;
  const { deployments } = state;
  const own = environmentDeployments(deployments, environment.id).filter(
    ({ trigger }) => trigger !== "rollback",
  );
  return {
    activeBuilds: own
      .filter(({ status }) => BUILDING.has(status))
      .map((deployment) => ({
        id: `build-${deployment.id}`,
        deploymentId: deployment.id,
        status: deployment.status === "queued" ? "queued" : "running",
        queuePosition: deployment.queuePosition ?? null,
        createdAt: deployment.createdAt,
      })),
    desiredRevisionId: deployments.desired.get(serviceId) ?? null,
    revisions: own
      .filter(({ status }) => !BUILDING.has(status))
      .flatMap((deployment) =>
        deployment.revisions
          .filter((revision) => revision.serviceId === serviceId)
          .map((revision) =>
            revisionSummary(deployments, deployment, revision),
          ),
      ),
  };
}

function projectDeployment(deployment: MockDeployment) {
  const { id, number, environmentId, status, commit, branch } = deployment;
  return {
    id,
    number,
    environmentId,
    status,
    commit,
    branch,
    createdAt: deployment.createdAt,
    finishedAt: deployment.finishedAt,
    trigger: deployment.trigger,
    revisionIds: BUILDING.has(status)
      ? []
      : deployment.revisions.map(({ revisionId }) => revisionId),
  };
}

function projectDeployments(
  state: MockState,
  projectId: string,
  query: URLSearchParams,
): Reply {
  const environments = projectEnvironments(state, projectId);
  if (!environments || state.deployments.projectRouteMissing) return NOT_FOUND;
  const environmentId = query.get("environmentId");
  const statuses = query.getAll("status");
  const deployments = environments
    .filter(({ id }) => environmentId === null || id === environmentId)
    .flatMap(({ id }) => environmentDeployments(state.deployments, id))
    .filter(({ status }) => statuses.length === 0 || statuses.includes(status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cursor = query.get("cursor");
  const start = Number(cursor ?? 0);
  const end = start + Number(query.get("limit") ?? DEFAULT_PAGE_SIZE);
  const page = {
    deployments: deployments.slice(start, end).map(projectDeployment),
    nextCursor: end < deployments.length ? String(end) : null,
  };
  if (cursor === null) return { status: 200, body: page };
  const first = {
    deployments: deployments.slice(0, end - start).map(projectDeployment),
    nextCursor: String(end - start),
  };
  return laterPage(state.deployments.laterPages, cursor, page, first);
}

interface MockPage {
  deployments: object[];
  nextCursor: string | null;
}

function laterPage(
  mode: LaterPages,
  cursor: string,
  page: MockPage,
  first: MockPage,
): Reply {
  const pages: Record<LaterPages, () => Reply> = {
    served: () => ({ status: 200, body: page }),
    refused: () => ({ status: 400, body: { error: "invalid_cursor" } }),
    repeated: () => ({ status: 200, body: { ...page, nextCursor: cursor } }),
    empty: () => ({
      status: 200,
      body: { deployments: [], nextCursor: String(Number(cursor) + 1) },
    }),
    ignored: () => ({ status: 200, body: first }),
  };
  return pages[mode]();
}

function buildsOf(deployment: MockDeployment) {
  const id = `build-${deployment.id}`;
  if (deployment.trigger === "rollback" || deployment.status === "queued") {
    return [];
  }
  if (deployment.status === "building") return [{ id, status: "running" }];
  if (deployment.buildFailure === undefined) {
    return [{ id, status: "succeeded" }];
  }
  return [
    {
      id,
      status: "failed",
      failureReason: {
        code: "install_failed",
        platform: false,
        summary: deployment.buildFailure,
        step: 2,
      },
    },
  ];
}

function deploymentDetail(deployment: MockDeployment) {
  const failedBuild = deployment.buildFailure !== undefined;
  return {
    id: deployment.id,
    status: deployment.status,
    failure:
      deployment.status === "failed"
        ? {
            key: failedBuild
              ? "deployment.build_failed"
              : "deployment.health_check_failed",
          }
        : null,
    builds: buildsOf(deployment),
  };
}

function rollback(
  state: MockState,
  serviceId: string,
  revisionId: string,
): Reply {
  const { deployments } = state;
  deployments.rollbacks.push({ serviceId, revisionId });
  const failures = deployments.failingRollbacks.get(serviceId) ?? 0;
  if (failures > 0) {
    deployments.failingRollbacks.set(serviceId, failures - 1);
    return { status: 500, body: { error: "rollback_failed" } };
  }
  const environment = serviceEnvironment(state, serviceId);
  const revision = history(state, serviceId)?.revisions.find(
    ({ id }) => id === revisionId,
  );
  if (!environment || !revision) return NOT_FOUND;
  if (!revision.canRollback) {
    return { status: 409, body: { error: "not_rollbackable" } };
  }
  rollServiceBack(deployments, {
    environmentId: environment.id,
    serviceId,
    revisionId,
  });
  return { status: 200, body: {} };
}

function health(environment: MockEnvironment, sleeping: ReadonlySet<string>) {
  return {
    environmentId: environment.id,
    services: environment.services.map(({ id, name }) => ({
      serviceId: id,
      name,
      readinessPath: null,
      livenessPath: null,
      check: null,
      runtime: {
        phase: sleeping.has(id) ? "sleeping" : "running",
        message: null,
        observedAt: new Date().toISOString(),
      },
    })),
  };
}

async function* counted(
  deployments: MockDeploymentState,
  name: string,
  events: AsyncIterable<MockEvent>,
): AsyncIterable<MockEvent> {
  deployments.openStreams.push(name);
  try {
    yield* events;
  } finally {
    deployments.openStreams.splice(deployments.openStreams.indexOf(name), 1);
  }
}

async function* progressEvents(
  deployments: MockDeploymentState,
  deployment: MockDeployment,
  signal: AbortSignal,
): AsyncIterable<MockEvent> {
  const feed = feedOf(deployments.progress, deployment.id);
  const from = feed.items.length;
  yield { event: "state", data: { status: deployment.status } };
  if (TERMINAL.has(deployment.status)) return;
  for await (const { item } of feed.read(from, signal)) {
    yield { event: "status-changed", data: { status: item } };
    if (TERMINAL.has(item)) return;
  }
}

async function* logEvents(
  deployments: MockDeploymentState,
  serviceId: string,
  lastEventId: string | undefined,
  signal: AbortSignal,
): AsyncIterable<MockEvent> {
  if (!deployments.desired.has(serviceId)) {
    yield { event: "not_deployed", data: {} };
    return;
  }
  const from = Number(lastEventId ?? 0) || 0;
  const feed = feedOf(deployments.logs, serviceId);
  for await (const { index, item } of feed.read(from, signal)) {
    if (item === null) {
      yield { event: "end", data: {} };
      return;
    }
    yield { event: "log", id: String(index + 1), data: item };
  }
}

function logs(
  state: MockState,
  serviceId: string,
  request: MockRequest,
): Reply {
  const { deployments } = state;
  if (!serviceEnvironment(state, serviceId)) return NOT_FOUND;
  deployments.logReads.push({
    serviceId,
    lastEventId: request.lastEventId ?? null,
  });
  if (deployments.busyLogReads > 0) {
    deployments.busyLogReads -= 1;
    return {
      status: 429,
      body: { error: "too_many_streams" },
      headers: { "retry-after": String(BUSY_RETRY_AFTER_S) },
    };
  }
  if (deployments.logOutage) {
    return { status: 503, body: { error: "unavailable" } };
  }
  return {
    status: 200,
    events: (signal) =>
      counted(
        deployments,
        `logs ${serviceId}`,
        logEvents(deployments, serviceId, request.lastEventId, signal),
      ),
  };
}

function progress(state: MockState, deploymentId: string): Reply {
  const { deployments } = state;
  const deployment = findDeployment(deployments, deploymentId);
  if (!deployment) return NOT_FOUND;
  return {
    status: 200,
    events: (signal) =>
      counted(
        deployments,
        `progress ${deploymentId}`,
        progressEvents(deployments, deployment, signal),
      ),
  };
}

function environmentReply(
  state: MockState,
  [projectId, environmentId]: string[],
  answer: (environment: MockEnvironment) => object,
): Reply {
  const environment = projectEnvironments(state, projectId)?.find(
    ({ id }) => id === environmentId,
  );
  return environment ? { status: 200, body: answer(environment) } : NOT_FOUND;
}

/** The Cloud API routes of deployments, environments and logs. */
export const DEPLOYMENT_ROUTES: SignedInRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments$/,
    answer: (state, _request, [projectId]) => {
      const environments = projectEnvironments(state, projectId);
      if (!environments) return NOT_FOUND;
      return {
        status: 200,
        body: {
          environments: environments.map((one) =>
            environmentDetail(state, one),
          ),
        },
      };
    },
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments\/([^/]+)$/,
    answer: (state, _request, path) =>
      environmentReply(state, path, (one) => environmentDetail(state, one)),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)\/environments\/([^/]+)\/health$/,
    answer: (state, _request, path) =>
      environmentReply(state, path, (one) =>
        health(one, state.deployments.sleeping),
      ),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/projects\/([^/]+)\/deployments$/,
    answer: (state, request, [projectId]) =>
      projectDeployments(state, projectId, request.query),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/services\/([^/]+)\/deployments$/,
    answer: (state, _request, [serviceId]) => {
      const found = history(state, serviceId);
      return found ? { status: 200, body: found } : NOT_FOUND;
    },
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/services\/([^/]+)\/deployments\/([^/]+)\/rollback$/,
    answer: (state, _request, [serviceId, revisionId]) =>
      rollback(state, serviceId, revisionId),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/services\/([^/]+)\/logs$/,
    answer: (state, request, [serviceId]) => logs(state, serviceId, request),
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/deployments\/([^/]+)$/,
    answer: (state, _request, [deploymentId]) => {
      const deployment = findDeployment(state.deployments, deploymentId);
      return deployment
        ? { status: 200, body: deploymentDetail(deployment) }
        : NOT_FOUND;
    },
  },
  {
    method: "GET",
    path: /^\/api\/cloud\/deployments\/([^/]+)\/progress$/,
    answer: (state, _request, [deploymentId]) => progress(state, deploymentId),
  },
];
