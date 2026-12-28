import {
  type CloudApi,
  CloudApiError,
  type DeploymentHistory,
  type EnvironmentDetail,
  type ProjectDeployment,
} from "@antelopejs/cloud-sdk";
import type {
  Deployment,
  DeploymentDetail,
  DeploymentFailure,
  RollbackMove,
  RollbackOutcome,
  RollbackPlan,
  ShippedRevision,
  Trigger,
} from "./deployment";
import {
  BUILD_PHASES,
  type CloudStatus,
  isTerminal,
  type Phase,
  parseStatus,
  phaseOf,
  reachedStep,
} from "./lifecycle";
import { deploymentRefusal } from "./refusals";

interface DeploymentRecord {
  readonly id: string;
  readonly environmentId: string;
  readonly status: CloudStatus | "unknown";
  readonly number: number | null;
  readonly commit: string | null;
  readonly branch: string | null;
  readonly trigger: Trigger | null;
  readonly createdAt: string | null;
  readonly finishedAt: string | null;
  readonly revisionIds: readonly string[];
}

interface ServiceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly history: DeploymentHistory;
}

interface EnvironmentSnapshot {
  readonly environment: EnvironmentDetail;
  readonly services: readonly ServiceSnapshot[];
}

const PAGE_SIZE = 100;
const MAX_DEPLOYMENTS = 1_000;
const SETTLED_LIMIT = 500;
const HTTP_NOT_FOUND = 404;

const settled = new Map<string, CloudStatus | "unknown">();

function remember(key: string, status: CloudStatus | "unknown"): void {
  if (!isTerminal(status)) return;
  settled.set(key, status);
  const oldest = settled.keys().next();
  if (settled.size > SETTLED_LIMIT && !oldest.done)
    settled.delete(oldest.value);
}

function historyReader(
  api: CloudApi,
): (serviceId: string) => Promise<DeploymentHistory> {
  const histories = new Map<string, Promise<DeploymentHistory>>();
  return (serviceId) => {
    const known = histories.get(serviceId);
    if (known) return known;
    const read = api.deploymentHistory(serviceId);
    histories.set(serviceId, read);
    return read;
  };
}

type HistoryReader = ReturnType<typeof historyReader>;

async function snapshotOf(
  environment: EnvironmentDetail,
  history: HistoryReader,
): Promise<EnvironmentSnapshot> {
  const services = await Promise.all(
    environment.services.map(async ({ id, name }) => ({
      id,
      name,
      history: await history(id),
    })),
  );
  return { environment, services };
}

function fromRoute(deployment: ProjectDeployment): DeploymentRecord {
  return {
    id: deployment.id,
    environmentId: deployment.environmentId,
    status: parseStatus(deployment.status),
    number: deployment.number,
    commit: deployment.commit,
    branch: deployment.branch,
    trigger: deployment.trigger,
    createdAt: deployment.createdAt,
    finishedAt: deployment.finishedAt,
    revisionIds: deployment.revisionIds,
  };
}

function idsOf({ environment, services }: EnvironmentSnapshot): string[] {
  const ids: (string | null | undefined)[] = [
    environment.target?.id,
    environment.serving?.id,
  ];
  for (const { history } of services) {
    ids.push(
      ...(history.activeBuilds ?? []).map((build) => build.deploymentId),
    );
    ids.push(...history.revisions.map((revision) => revision.deploymentId));
  }
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

function revisionsOf(snapshot: EnvironmentSnapshot, deploymentId: string) {
  return snapshot.services.flatMap(({ history }) =>
    history.revisions.filter(
      (revision) => revision.deploymentId === deploymentId,
    ),
  );
}

async function statusOf(
  api: CloudApi,
  snapshot: EnvironmentSnapshot,
  deploymentId: string,
): Promise<CloudStatus | "unknown"> {
  const { serving, target } = snapshot.environment;
  const known = [target, serving].find((one) => one?.id === deploymentId);
  if (known) return parseStatus(known.status);
  const build = snapshot.services
    .flatMap(({ history }) => history.activeBuilds ?? [])
    .find((one) => one.deploymentId === deploymentId);
  const building = build ? BUILD_PHASES.get(build.status) : undefined;
  if (building) return building;
  const memo = settled.get(deploymentId);
  if (memo) return memo;
  const status = parseStatus((await api.readDeployment(deploymentId)).status);
  remember(deploymentId, status);
  return status;
}

async function composedRecord(
  api: CloudApi,
  snapshot: EnvironmentSnapshot,
  id: string,
): Promise<DeploymentRecord> {
  const { serving, target } = snapshot.environment;
  const known = [target, serving].find((one) => one?.id === id) ?? null;
  const revisions = revisionsOf(snapshot, id);
  const build = revisions.find((revision) => revision.build)?.build ?? null;
  const builds = snapshot.services.flatMap(
    ({ history }) => history.activeBuilds ?? [],
  );
  const createdAt = [
    known?.createdAt,
    ...builds
      .filter((one) => one.deploymentId === id)
      .map((one) => one.createdAt),
    ...revisions.map((revision) => revision.createdAt),
  ].find((at): at is string => typeof at === "string");
  return {
    id,
    environmentId: snapshot.environment.id,
    status: await statusOf(api, snapshot, id),
    number: known?.number ?? null,
    commit: known ? known.commit : (build?.commit ?? null),
    branch: known ? known.branch : (build?.branch ?? null),
    trigger: null,
    createdAt: createdAt ?? null,
    finishedAt: null,
    revisionIds: revisions.map((revision) => revision.id),
  };
}

function newestFirst(a: DeploymentRecord, b: DeploymentRecord): number {
  return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
}

async function composedRecords(
  api: CloudApi,
  environments: readonly EnvironmentDetail[],
  history: HistoryReader,
): Promise<DeploymentRecord[]> {
  const snapshots = await Promise.all(
    environments.map((environment) => snapshotOf(environment, history)),
  );
  const records = await Promise.all(
    snapshots.flatMap((snapshot) =>
      idsOf(snapshot).map((id) => composedRecord(api, snapshot, id)),
    ),
  );
  return records.sort(newestFirst);
}

/** The project's deployments, and whether a failed page cut the list short. */
interface RecordList {
  readonly records: DeploymentRecord[];
  readonly cutShort: boolean;
}

/**
 * The project's deployments from the Cloud project route, newest first, up
 * to {@link MAX_DEPLOYMENTS}. Only the first page's refusal reaches the
 * caller. A later page that fails cuts the list short; one that adds no new
 * deployment, or a repeated cursor, ends it. With `untilId`, so does the page
 * that holds that deployment.
 */
async function routeRecords(
  api: CloudApi,
  projectId: string,
  untilId?: string,
): Promise<RecordList> {
  const first = await api.projectDeployments.list(projectId, {
    limit: PAGE_SIZE,
  });
  const records = first.deployments.map(fromRoute);
  const ids = new Set(records.map(({ id }) => id));
  const cursors = new Set<string>();
  let cursor = first.nextCursor;
  while (
    cursor !== null &&
    !cursors.has(cursor) &&
    records.length < MAX_DEPLOYMENTS &&
    (untilId === undefined || !ids.has(untilId))
  ) {
    cursors.add(cursor);
    const limit = Math.min(PAGE_SIZE, MAX_DEPLOYMENTS - records.length);
    const page = await api.projectDeployments
      .list(projectId, { cursor, limit })
      .catch(() => null);
    if (!page) return { records, cutShort: true };
    const fresh = page.deployments.filter(({ id }) => !ids.has(id));
    if (fresh.length === 0) break;
    for (const deployment of fresh) ids.add(deployment.id);
    records.push(...fresh.map(fromRoute));
    cursor = page.nextCursor;
  }
  return { records, cutShort: false };
}

function isRouteMissing(
  error: unknown,
): error is CloudApiError & { status: typeof HTTP_NOT_FOUND } {
  return error instanceof CloudApiError && error.status === HTTP_NOT_FOUND;
}

async function readRecords(
  api: CloudApi,
  projectId: string,
  environments: readonly EnvironmentDetail[],
  history: HistoryReader,
  untilId?: string,
): Promise<RecordList> {
  try {
    return await routeRecords(api, projectId, untilId);
  } catch (error) {
    if (!isRouteMissing(error)) throw error;
  }
  return {
    records: await composedRecords(api, environments, history),
    cutShort: false,
  };
}

function dateOf(at: string | null): Date | null {
  return at === null ? null : new Date(at);
}

/**
 * Where a deployment stands among the environments read before its `status`.
 * One that went live between the two reads keeps the running status its
 * environment gave, so it is followed and read again: {@link phaseOf} alone
 * would call it superseded, since the environment does not serve it yet.
 */
function phaseIn(
  { serving, target }: EnvironmentDetail,
  id: string,
  status: CloudStatus | "unknown",
): Phase {
  if (status === "succeeded" && target?.id === id) {
    const before = parseStatus(target.status);
    if (!isTerminal(before)) return before;
  }
  return phaseOf(status, serving?.id === id);
}

function toDeployment(
  record: DeploymentRecord,
  environment: EnvironmentDetail,
  status: CloudStatus | "unknown" = record.status,
): Deployment {
  return {
    id: record.id,
    environment: { id: environment.id, name: environment.name },
    phase: phaseIn(environment, record.id, status),
    number: record.number,
    commit: record.commit,
    branch: record.branch,
    trigger: record.trigger,
    startedAt: dateOf(record.createdAt),
    finishedAt: dateOf(record.finishedAt),
  };
}

function withEnvironments(
  records: readonly DeploymentRecord[],
  environments: readonly EnvironmentDetail[],
): Deployment[] {
  const byId = new Map(environments.map((one) => [one.id, one]));
  return records.flatMap((record) => {
    const environment = byId.get(record.environmentId);
    return environment ? [toDeployment(record, environment)] : [];
  });
}

/**
 * Every deployment of the project, newest first. The seam for the Cloud
 * project route: it reads that route, and composes the list from the
 * environments and their services' histories only while it answers 404.
 */
export async function readDeployments(
  api: CloudApi,
  projectId: string,
): Promise<Deployment[]> {
  const environments = await api.environments.list(projectId);
  const { records } = await readRecords(
    api,
    projectId,
    environments,
    historyReader(api),
  );
  return withEnvironments(records, environments);
}

/**
 * The {@link PAGE_SIZE} newest deployments of one environment, newest first,
 * in one request. While the Cloud project route answers 404, composes them
 * from that environment's services' histories, as {@link readDeployments} does.
 */
export async function readNewestDeployments(
  api: CloudApi,
  projectId: string,
  environment: EnvironmentDetail,
): Promise<Deployment[]> {
  try {
    const page = await api.projectDeployments.list(projectId, {
      environmentId: environment.id,
      limit: PAGE_SIZE,
    });
    return withEnvironments(page.deployments.map(fromRoute), [environment]);
  } catch (error) {
    if (!isRouteMissing(error)) throw error;
  }
  const composed = await composedRecords(
    api,
    [environment],
    historyReader(api),
  );
  return withEnvironments(composed, [environment]);
}

function revisionOfDeployment(
  history: DeploymentHistory,
  record: DeploymentRecord,
) {
  const revisionIds = new Set(record.revisionIds);
  return history.revisions.find(
    (one) => one.deploymentId === record.id || revisionIds.has(one.id),
  );
}

function isShippedByDeployments(
  history: DeploymentHistory,
  record: DeploymentRecord,
): boolean {
  return (
    revisionOfDeployment(history, record) !== undefined ||
    history.revisions.some(({ deploymentId }) => Boolean(deploymentId))
  );
}

function planRollback(
  snapshot: EnvironmentSnapshot,
  record: DeploymentRecord,
): RollbackPlan {
  const { environment, services } = snapshot;
  if (environment.serving?.id === record.id) {
    return { kind: "refused", reason: "rollback_serving" };
  }
  const target = environment.target;
  if (target && !isTerminal(parseStatus(target.status))) {
    return { kind: "refused", reason: "rollback_in_progress" };
  }
  const moves: RollbackMove[] = [];
  const shipped = services.filter(({ history }) =>
    isShippedByDeployments(history, record),
  );
  for (const { id, name, history } of shipped) {
    const revision = revisionOfDeployment(history, record);
    const isBack = revision?.id === history.desiredRevisionId;
    if (!revision || (!isBack && !revision.canRollback)) {
      return { kind: "refused", reason: "rollback_missing_revision" };
    }
    if (!isBack) {
      moves.push({ serviceId: id, serviceName: name, revisionId: revision.id });
    }
  }
  if (moves.length === 0)
    return { kind: "refused", reason: "rollback_serving" };
  return { kind: "ready", environmentName: environment.name, moves };
}

function shippedRevisions(
  snapshot: EnvironmentSnapshot,
  record: DeploymentRecord,
): ShippedRevision[] {
  return snapshot.services.flatMap(({ id, name, history }) => {
    const revision = revisionOfDeployment(history, record);
    return revision
      ? [{ serviceId: id, serviceName: name, revisionNumber: revision.number }]
      : [];
  });
}

function queuePositionOf(
  snapshot: EnvironmentSnapshot,
  deploymentId: string,
): number | null {
  const positions = snapshot.services
    .flatMap(({ history }) => history.activeBuilds ?? [])
    .filter((build) => build.deploymentId === deploymentId)
    .map((build) => build.queuePosition)
    .filter((position): position is number => position !== null);
  return positions.length > 0 ? Math.min(...positions) : null;
}

type CloudDeployment = Awaited<ReturnType<CloudApi["readDeployment"]>>;

/** Why a failed or cancelled deployment stopped, and null in every other phase. */
export function failureOf(
  phase: Phase,
  detail: CloudDeployment,
): DeploymentFailure | null {
  if (phase !== "failed" && phase !== "cancelled") return null;
  const builds = detail.builds ?? [];
  const failedBuild = builds.find((build) => build.failureReason);
  const reason =
    failedBuild?.failureReason ?? deploymentRefusal(detail.failure?.key);
  return {
    step: reachedStep(builds),
    summary: reason?.summary ?? null,
    platform: reason?.platform ?? false,
    buildId: failedBuild?.id ?? null,
  };
}

interface FoundDeployment {
  readonly record: DeploymentRecord;
  readonly environment: EnvironmentDetail;
  readonly history: HistoryReader;
}

async function findDeployment(
  api: CloudApi,
  projectId: string,
  deploymentId: string,
): Promise<FoundDeployment | null> {
  const environments = await api.environments.list(projectId);
  const history = historyReader(api);
  const { records, cutShort } = await readRecords(
    api,
    projectId,
    environments,
    history,
    deploymentId,
  );
  const record = records.find((one) => one.id === deploymentId);
  if (!record && cutShort) {
    throw new Error("The Cloud failed a page of the project's deployments");
  }
  const environment = environments.find(
    (one) => one.id === record?.environmentId,
  );
  return record && environment ? { record, environment, history } : null;
}

/**
 * One deployment of the project, or null when no environment of the project
 * ran it. When both its services' histories and its own read fail, throws the
 * histories' error.
 */
export async function readDeployment(
  api: CloudApi,
  projectId: string,
  deploymentId: string,
): Promise<DeploymentDetail | null> {
  const found = await findDeployment(api, projectId, deploymentId);
  if (!found) return null;
  const { record, environment, history } = found;
  const [snapshotRead, detailRead] = await Promise.allSettled([
    snapshotOf(environment, history),
    api.readDeployment(deploymentId),
  ]);
  if (snapshotRead.status === "rejected") throw snapshotRead.reason;
  if (detailRead.status === "rejected") throw detailRead.reason;
  const snapshot = snapshotRead.value;
  const detail = detailRead.value;
  const deployment = toDeployment(
    record,
    environment,
    parseStatus(detail.status),
  );
  const serving = environment.serving;
  return {
    ...deployment,
    revisions: shippedRevisions(snapshot, record),
    reached: reachedStep(detail.builds ?? []),
    queuePosition: queuePositionOf(snapshot, deploymentId),
    failure: failureOf(deployment.phase, detail),
    serving: serving ? { id: serving.id, number: serving.number } : null,
    rollback: planRollback(snapshot, record),
  };
}

/**
 * Rolls the environment holding `deploymentId` back to it: reads the
 * histories again, plans, then calls `api.rollback` service by service. A
 * refusal comes before any write. A failure after the first move answers
 * `partial`, and running it again moves only what is left.
 */
export async function rollBack(
  api: CloudApi,
  projectId: string,
  deploymentId: string,
): Promise<RollbackOutcome> {
  const found = await findDeployment(api, projectId, deploymentId);
  if (!found) return { kind: "refused", reason: "rollback_not_found" };
  const snapshot = await snapshotOf(found.environment, found.history);
  const plan = planRollback(snapshot, found.record);
  if (plan.kind === "refused") return plan;
  const moved: string[] = [];
  for (const move of plan.moves) {
    try {
      await api.rollback(move.serviceId, move.revisionId);
    } catch (error) {
      if (moved.length === 0) throw error;
      const left = plan.moves.slice(moved.length).map((one) => one.serviceName);
      return { kind: "partial", moved, left };
    }
    moved.push(move.serviceName);
  }
  return { kind: "done", environmentName: plan.environmentName };
}
