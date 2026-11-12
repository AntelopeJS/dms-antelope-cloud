import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import {
  type BuildLogState,
  buildLogControls,
  createBuildLogState,
  type MockBuildLogs,
} from "./mock-cloud-build-logs";
import {
  type CommitPush,
  commitPushSchema,
  deployCommit,
} from "./mock-cloud-commits";
import { createFeed, type MockFeed } from "./mock-cloud-feed";
import { DEFAULT_DEPLOYMENTS, DEFAULT_LOGS } from "./mock-cloud-story";

/** Every deployment status, in the order a deployment moves through them. */
export const STATUSES = [
  "queued",
  "building",
  "checking",
  "switching",
  "succeeded",
  "failed",
  "cancelled",
] as const;

/** A deployment status the mock reports. */
export type MockStatus = (typeof STATUSES)[number];

/** What started a mock deployment. */
export type MockTrigger =
  | "push"
  | "promotion"
  | "rollback"
  | "upload"
  | "restart";

/** A deployment as a test writes it. */
export interface MockDeployment {
  id: string;
  number: number;
  environmentId: string;
  status: MockStatus;
  trigger: MockTrigger;
  commit: string | null;
  branch: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** The revision it rolls out for each service of its environment. */
  revisions: { serviceId: string; revisionId: string; number: number }[];
  /** The summary of a failed build; the build succeeded when absent. */
  buildFailure?: string;
  /** The key AntelopeJS Cloud ends it with when it failed for a reason of the Cloud's own; a made-up one when absent. */
  failureKey?: string;
  queuePosition?: number;
}

/** A line a service printed; `null` in a feed ends the stream for good. */
export interface MockLogLine {
  at: string;
  level: string;
  message: string;
  instance: string | null;
}

/** What the deployments half of the mock remembers. */
export interface MockDeploymentState {
  deployments: MockDeployment[];
  /** Environment id → the deployment it serves. */
  serving: Map<string, string>;
  /** Service id → the revision it runs. */
  desired: Map<string, string>;
  progress: Map<string, MockFeed<MockStatus>>;
  logs: Map<string, MockFeed<MockLogLine | null>>;
  sleeping: Set<string>;
  /** How many of the next log reads answer 429. */
  busyLogReads: number;
  /** Log reads answer 503 until it is lifted. */
  logOutage: boolean;
  /** Service id → how many of its next rollbacks answer 500. */
  failingRollbacks: Map<string, number>;
  /** The project route answers 404, as the Cloud does until it ships it. */
  projectRouteMissing: boolean;
  /** How the project route answers a page after the first. */
  laterPages: LaterPages;
  logReads: { serviceId: string; lastEventId: string | null }[];
  /** Every rollback asked, answered or not. */
  rollbacks: { serviceId: string; revisionId: string }[];
  /** One entry per stream open now: `progress <id>` or `logs <serviceId>`. */
  openStreams: string[];
  /** Whether the build of the next promotion or push fails. */
  failNextBuild: boolean;
  /** The log each build wrote, and the reads asked of them. */
  buildLogs: BuildLogState;
}

/**
 * How the project route answers a page after the first: as the Cloud should
 * (`served`), with 400 `invalid_cursor` (`refused`), with the same next
 * cursor every time (`repeated`), empty with a next cursor (`empty`), or as
 * the first page, its cursor ignored (`ignored`).
 */
export type LaterPages =
  | "served"
  | "refused"
  | "repeated"
  | "empty"
  | "ignored";

/**
 * In-process control of the deployments half, `MockCloud.deployments`. The
 * e2e run reaches the same controls under `/__mock/deployments/`.
 */
export interface MockDeployments {
  /** Replaces the deployments; serving and running revisions follow from the succeeded ones. */
  set(deployments: MockDeployment[]): void;
  /** Moves a deployment to `status`; its open progress streams hear it. */
  advance(deploymentId: string, status: MockStatus): void;
  /** Starts a queued deployment of a pushed commit and answers its id. */
  deployCommit(push: CommitPush): string;
  /** Appends a line to a service's logs; its open log streams get it. */
  log(serviceId: string, line: { level: string; message: string }): void;
  /** Ends a service's log streams for good, with the Cloud's `end` event. */
  endLogs(serviceId: string): void;
  /** Ends every open stream as a network drop would; `outage` keeps log reads failing until {@link restore}. */
  dropStreams(outage?: boolean): void;
  /** Lets log reads through again after an outage. */
  restore(): void;
  setSleeping(serviceId: string, sleeping: boolean): void;
  refuseLogReads(times: number): void;
  failRollbacks(serviceId: string, times: number): void;
  /** Makes the project deployments route answer, or answer 404 as today's Cloud does. */
  setProjectRoute(available: boolean): void;
  setLaterPages(mode: LaterPages): void;
  readonly logReads: readonly {
    serviceId: string;
    lastEventId: string | null;
  }[];
  readonly rollbacks: readonly { serviceId: string; revisionId: string }[];
  readonly openStreams: readonly string[];
  /** The log of each build, and what was read of them. */
  readonly buildLogs: MockBuildLogs;
}

/** Statuses after which a deployment changes no more. */
export const TERMINAL = new Set<MockStatus>([
  "succeeded",
  "failed",
  "cancelled",
]);
/** Statuses of a deployment whose build has not produced its revisions yet. */
export const BUILDING = new Set<MockStatus>(["queued", "building"]);
const NO_CONTENT: Reply = { status: 204 };

/** Orders deployments newest first, the higher number first among those made at once. */
export function newestFirst(a: MockDeployment, b: MockDeployment): number {
  return b.createdAt.localeCompare(a.createdAt) || b.number - a.number;
}

export function feedOf<T>(
  feeds: Map<string, MockFeed<T>>,
  key: string,
): MockFeed<T> {
  const known = feeds.get(key);
  if (known) return known;
  const feed = createFeed<T>();
  feeds.set(key, feed);
  return feed;
}

function settle(state: MockDeploymentState): void {
  state.serving.clear();
  state.desired.clear();
  const live = state.deployments
    .filter(({ status }) => status === "succeeded")
    .sort((a, b) => newestFirst(b, a));
  for (const deployment of live) goLive(state, deployment);
}

function goLive(state: MockDeploymentState, deployment: MockDeployment): void {
  state.serving.set(deployment.environmentId, deployment.id);
  for (const { serviceId, revisionId } of deployment.revisions) {
    state.desired.set(serviceId, revisionId);
  }
}

/** A deployments state holding `deployments`, the default story when none is given. */
export function createDeploymentState(
  deployments: MockDeployment[] = DEFAULT_DEPLOYMENTS,
): MockDeploymentState {
  const state: MockDeploymentState = {
    deployments: deployments.map((deployment) => ({ ...deployment })),
    serving: new Map(),
    desired: new Map(),
    progress: new Map(),
    logs: new Map(),
    sleeping: new Set(),
    busyLogReads: 0,
    logOutage: false,
    failingRollbacks: new Map(),
    projectRouteMissing: false,
    laterPages: "served",
    logReads: [],
    rollbacks: [],
    openStreams: [],
    failNextBuild: false,
    buildLogs: createBuildLogState(),
  };
  settle(state);
  for (const [serviceId, lines] of DEFAULT_LOGS) {
    const feed = feedOf(state.logs, serviceId);
    for (const line of lines) feed.push(line);
  }
  return state;
}

export function findDeployment(
  state: MockDeploymentState,
  deploymentId: string,
): MockDeployment | undefined {
  return state.deployments.find(({ id }) => id === deploymentId);
}

export function environmentDeployments(
  state: MockDeploymentState,
  environmentId: string,
): MockDeployment[] {
  return state.deployments
    .filter((deployment) => deployment.environmentId === environmentId)
    .sort(newestFirst);
}

/** The number of an environment's next deployment: the Cloud counts them up within each environment. */
function nextNumber(state: MockDeploymentState, environmentId: string): number {
  const numbers = environmentDeployments(state, environmentId).map(
    ({ number }) => number,
  );
  return Math.max(0, ...numbers) + 1;
}

/** A build of `commit` that a promotion or a push asks of an environment. */
export interface MockBuild {
  environmentId: string;
  branch: string | null;
  /** The services it ships a revision to. */
  serviceIds: readonly string[];
  commit: string;
  trigger: MockTrigger;
}

const FAILED_BUILD = "The build failed";

/**
 * Records `build` as a deployment that ended at once: it fails when
 * {@link MockDeploymentState.failNextBuild} says so, and the environment
 * keeps serving what it served, else it goes live.
 */
export function deploy(
  state: MockDeploymentState,
  build: MockBuild,
): MockDeployment {
  const number = nextNumber(state, build.environmentId);
  const failed = state.failNextBuild;
  state.failNextBuild = false;
  const now = new Date().toISOString();
  const deployment: MockDeployment = {
    id: `dep-${build.environmentId}-${number}`,
    number,
    environmentId: build.environmentId,
    status: failed ? "failed" : "succeeded",
    trigger: build.trigger,
    commit: build.commit,
    branch: build.branch,
    createdAt: now,
    finishedAt: now,
    revisions: failed
      ? []
      : build.serviceIds.map((serviceId) => ({
          serviceId,
          revisionId: `rev-${serviceId}-${number}`,
          number,
        })),
  };
  if (failed) deployment.buildFailure = FAILED_BUILD;
  state.deployments.push(deployment);
  if (!failed) goLive(state, deployment);
  return deployment;
}

/**
 * Replaces the deployments of the environments `environmentIds` names with
 * `deployments`; what every environment serves and runs follows again from
 * the succeeded ones.
 */
export function replaceDeployments(
  state: MockDeploymentState,
  environmentIds: ReadonlySet<string>,
  deployments: MockDeployment[],
): void {
  state.deployments = [
    ...state.deployments.filter(
      ({ environmentId }) => !environmentIds.has(environmentId),
    ),
    ...deployments,
  ];
  settle(state);
}

function advance(
  state: MockDeploymentState,
  deploymentId: string,
  status: MockStatus,
): void {
  const deployment = findDeployment(state, deploymentId);
  if (!deployment) throw new Error(`No mock deployment ${deploymentId}`);
  deployment.status = status;
  deployment.queuePosition = undefined;
  if (TERMINAL.has(status)) deployment.finishedAt = new Date().toISOString();
  if (status === "succeeded") goLive(state, deployment);
  feedOf(state.progress, deploymentId).push(status);
}

function runs(state: MockDeploymentState, deployment: MockDeployment): boolean {
  return deployment.revisions.every(
    ({ serviceId, revisionId }) => state.desired.get(serviceId) === revisionId,
  );
}

/**
 * Moves a service back to a revision. Once every service of its environment
 * runs the revisions of one earlier deployment, records the rollback
 * deployment that serves them, as the Cloud does.
 */
export function rollServiceBack(
  state: MockDeploymentState,
  move: { environmentId: string; serviceId: string; revisionId: string },
): void {
  state.desired.set(move.serviceId, move.revisionId);
  const deployments = environmentDeployments(state, move.environmentId);
  const back = deployments.find(
    (deployment) =>
      deployment.trigger !== "rollback" &&
      deployment.status === "succeeded" &&
      runs(state, deployment),
  );
  const served = findDeployment(
    state,
    state.serving.get(move.environmentId) ?? "",
  );
  if (!back || (served && runs(state, served))) return;
  const now = new Date().toISOString();
  const rollback: MockDeployment = {
    id: `dep-rollback-${state.deployments.length + 1}`,
    number: nextNumber(state, move.environmentId),
    environmentId: move.environmentId,
    status: "succeeded",
    trigger: "rollback",
    commit: null,
    branch: null,
    createdAt: now,
    finishedAt: now,
    revisions: back.revisions.map((revision) => ({ ...revision })),
  };
  state.deployments.push(rollback);
  state.serving.set(move.environmentId, rollback.id);
}

/** The in-process controls of the deployments half of a mock's state. */
export function deploymentControls(state: MockState): MockDeployments {
  const deployments = () => state.deployments;
  return {
    set(list) {
      state.deployments = createDeploymentState(list);
    },
    advance(deploymentId, status) {
      advance(deployments(), deploymentId, status);
    },
    deployCommit(push) {
      return deployCommit(state, push);
    },
    log(serviceId, line) {
      feedOf(deployments().logs, serviceId).push({
        at: new Date().toISOString(),
        level: line.level,
        message: line.message,
        instance: `${serviceId}-1`,
      });
    },
    endLogs(serviceId) {
      feedOf(deployments().logs, serviceId).push(null);
    },
    dropStreams(outage = false) {
      deployments().logOutage = outage;
      for (const feed of deployments().progress.values()) feed.drop();
      for (const feed of deployments().logs.values()) feed.drop();
    },
    restore() {
      deployments().logOutage = false;
    },
    setSleeping(serviceId, sleeping) {
      if (sleeping) deployments().sleeping.add(serviceId);
      else deployments().sleeping.delete(serviceId);
    },
    refuseLogReads(times) {
      deployments().busyLogReads = times;
    },
    failRollbacks(serviceId, times) {
      deployments().failingRollbacks.set(serviceId, times);
    },
    setProjectRoute(available) {
      deployments().projectRouteMissing = !available;
    },
    setLaterPages(mode) {
      deployments().laterPages = mode;
    },
    get logReads() {
      return [...deployments().logReads];
    },
    get rollbacks() {
      return [...deployments().rollbacks];
    },
    get openStreams() {
      return [...deployments().openStreams];
    },
    buildLogs: buildLogControls(state),
  };
}

const controlSchemas = {
  advance: z.object({ deploymentId: z.string(), status: z.enum(STATUSES) }),
  log: z.object({
    serviceId: z.string(),
    level: z.string(),
    message: z.string(),
  }),
  service: z.object({ serviceId: z.string() }),
  drop: z.object({ outage: z.boolean().optional() }),
  sleep: z.object({ serviceId: z.string(), sleeping: z.boolean() }),
  times: z.object({ times: z.number().int().min(0) }),
  failRollbacks: z.object({
    serviceId: z.string(),
    times: z.number().int().min(0),
  }),
  projectRoute: z.object({ available: z.boolean() }),
};

/** The `/__mock/deployments/*` control routes, keyed by `METHOD path`. */
export const DEPLOYMENT_CONTROLS = new Map<
  string,
  (state: MockState, body: string) => Reply
>([
  [
    "POST /__mock/deployments/advance",
    (state, body) => {
      const { deploymentId, status } = controlSchemas.advance.parse(
        JSON.parse(body),
      );
      deploymentControls(state).advance(deploymentId, status);
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/commit",
    (state, body) => ({
      status: 200,
      body: {
        deploymentId: deploymentControls(state).deployCommit(
          commitPushSchema.parse(JSON.parse(body)),
        ),
      },
    }),
  ],
  [
    "POST /__mock/deployments/log",
    (state, body) => {
      const { serviceId, ...line } = controlSchemas.log.parse(JSON.parse(body));
      deploymentControls(state).log(serviceId, line);
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/end-logs",
    (state, body) => {
      deploymentControls(state).endLogs(
        controlSchemas.service.parse(JSON.parse(body)).serviceId,
      );
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/drop",
    (state, body) => {
      deploymentControls(state).dropStreams(
        controlSchemas.drop.parse(JSON.parse(body)).outage,
      );
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/restore",
    (state) => {
      deploymentControls(state).restore();
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/sleep",
    (state, body) => {
      const { serviceId, sleeping } = controlSchemas.sleep.parse(
        JSON.parse(body),
      );
      deploymentControls(state).setSleeping(serviceId, sleeping);
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/busy",
    (state, body) => {
      deploymentControls(state).refuseLogReads(
        controlSchemas.times.parse(JSON.parse(body)).times,
      );
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/fail-rollbacks",
    (state, body) => {
      const { serviceId, times } = controlSchemas.failRollbacks.parse(
        JSON.parse(body),
      );
      deploymentControls(state).failRollbacks(serviceId, times);
      return NO_CONTENT;
    },
  ],
  [
    "POST /__mock/deployments/project-route",
    (state, body) => {
      const { available } = controlSchemas.projectRoute.parse(JSON.parse(body));
      deploymentControls(state).setProjectRoute(available);
      return NO_CONTENT;
    },
  ],
]);
