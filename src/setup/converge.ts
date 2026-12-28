import {
  type CloudApi,
  CloudApiError,
  type EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import { answerOf, answerText, callCloud } from "../connection/cloud";
import type { ActiveConnection } from "../connection/current";
import {
  type CloudRefusals,
  refuseCloud,
  unprocessable,
} from "../connection/refusals";
import { DASHBOARD_REFUSALS, ensureDashboard } from "../dashboard/service";
import { logDecision } from "../log";
import { ADDRESS_REFUSALS, openEnvironment } from "../environments/address";
import {
  APP_SERVICE,
  serviceAppName,
  serviceRolesOf,
} from "../environments/roles";
import { connectEnvironment } from "../resources/apply";
import { inVariablesTurn, writeDecided } from "../variables/decide";
import {
  type Deployment,
  deployEnvironment,
  ORIGIN_UNREACHABLE,
  REPOSITORY_UNREADABLE,
} from "./deploy";
import {
  type Expected,
  decidedValuesOf,
  readEnvironmentState,
  readProjectNow,
} from "./lacks";
import { type RolloutItem, type StepName, storageItemOf } from "./items";
import { giveAppVolume, VOLUME_REFUSALS } from "./volume";

const UNKNOWN_ENVIRONMENT: CloudRefusals = {
  missing: unprocessable("unknown_environment"),
};

/** Every step that fills an environment, which asking for its first build needs. */
const FILLING_STEPS: readonly StepName[] = [
  "app",
  "storage",
  "address",
  "dashboard",
  "resources",
  "connection",
  "variables",
];

function deployItemOf(name: string, deployment: Deployment): RolloutItem {
  if (
    deployment.kind === ORIGIN_UNREACHABLE ||
    deployment.kind === REPOSITORY_UNREADABLE
  ) {
    const code = deployment.kind;
    return { step: "deploy", name, outcome: "failed", status: null, code };
  }
  return deployment.kind === "started"
    ? {
        step: "deploy",
        name,
        outcome: "started",
        branch: deployment.branch,
        commit: deployment.commit,
        version: deployment.version,
      }
    : { step: "deploy", name, outcome: deployment.kind };
}

/** What the steps of one environment have done so far. */
interface Run {
  readonly connection: ActiveConnection;
  readonly projectId: string;
  readonly environmentId: string;
  /** The environment's name, which the items name it by. */
  readonly name: string;
  /** What the plan expects of it. */
  readonly expected: Expected;
  readonly items: RolloutItem[];
  readonly failed: Set<StepName>;
}

async function freshEnvironment(
  api: CloudApi,
  { projectId, environmentId }: Run,
): Promise<EnvironmentDetail> {
  const environments = await api.environments.list(projectId);
  const environment = environments.find(({ id }) => id === environmentId);
  if (!environment) {
    throw new CloudApiError(404, "cloud.errors.project.unknown_environment");
  }
  return environment;
}

/** What a step needs before it runs, and the refusals it stops the run on. */
interface StepRules {
  /** The steps this one needs: it is left undone when one failed. */
  readonly needs?: readonly StepName[];
  /** The refusals a page gives words to, such as an address another service holds. */
  readonly named?: CloudRefusals;
}

/**
 * Runs one step against AntelopeJS Cloud. An answer that is not a value is
 * recorded as the step's failure, with its status and error code, and the
 * run goes on; a refused token, no answer at all, or a refusal the rules
 * name stops it.
 */
async function step<T>(
  run: Run,
  name: StepName,
  { needs = [], named }: StepRules,
  call: (api: CloudApi) => Promise<T>,
  itemsOf: (value: T) => RolloutItem[],
): Promise<void> {
  const after = needs.find((need) => run.failed.has(need));
  if (after !== undefined) {
    run.items.push({ step: name, name: run.name, outcome: "skipped", after });
    logDecision(`apply ${run.name}: ${name} skipped, ${after} failed`);
    return;
  }
  const answer = await callCloud(run.connection, call);
  if (answer.kind === "ok") {
    const items = itemsOf(answer.value);
    run.items.push(...items);
    for (const { outcome } of items) {
      logDecision(`apply ${run.name}: ${name} ${outcome}`);
    }
    return;
  }
  const { status, code } = answerOf(answer);
  if (answer.kind === "revoked" || status === null) {
    logDecision(`apply ${run.name}: ${name} stopped, no usable answer`);
    throw await refuseCloud(run.connection._id, answer, UNKNOWN_ENVIRONMENT);
  }
  if (named && answer.kind === "refused" && named.codes?.has(answer.code)) {
    logDecision(`apply ${run.name}: ${name} stopped, refused with ${code}`);
    throw await refuseCloud(run.connection._id, answer, named);
  }
  run.failed.add(name);
  run.items.push({
    step: name,
    name: run.name,
    outcome: "failed",
    status,
    code,
  });
  logDecision(
    `apply ${run.name}: ${name} failed, AntelopeJS Cloud answered ${answerText({ status, code })}`,
  );
}

async function ensureApp(
  api: CloudApi,
  run: Run,
): Promise<Extract<RolloutItem, { step: "app" }>["outcome"]> {
  const { projectId, environmentId, expected } = run;
  const environment = await freshEnvironment(api, run);
  const roles = await serviceRolesOf(api, projectId, environment);
  if (roles.apps.length > 1) return "not_one_app";
  if (roles.apps.length === 1) return "existing";
  const { slug } = await api.readProject(projectId);
  const { address } = expected;
  await api.createService(projectId, environmentId, {
    name: APP_SERVICE,
    appName: serviceAppName(slug, environment.name, APP_SERVICE),
    source: { type: "repository", repository: expected.repository },
    port: address.kind === "public" ? address.port : null,
    isPublic: address.kind === "public",
  });
  return "created";
}

async function ensureResources(
  api: CloudApi,
  { projectId, environmentId, expected }: Run,
): Promise<"created" | "existing"> {
  const { packages } = expected;
  if (packages.length === 0) return "existing";
  const plan = await api.planResources(projectId, environmentId, packages);
  if (plan.create.length === 0) return "existing";
  await api.applyResources(projectId, environmentId, packages);
  return "created";
}

async function ensureConnection(
  api: CloudApi,
  run: Run,
): Promise<"connected" | "existing"> {
  const environment = await freshEnvironment(api, run);
  const connected = await connectEnvironment(
    api,
    run.projectId,
    environment,
    run.expected.config,
  );
  return connected === 0 ? "existing" : "connected";
}

async function ensureVariables(
  api: CloudApi,
  { projectId, environmentId, expected }: Run,
): Promise<"set" | "existing"> {
  const state = await readEnvironmentState(
    api,
    await readProjectNow(api, projectId),
    environmentId,
    expected,
  );
  const plan = decidedValuesOf(state, expected);
  if (plan.sets.length === 0) return "existing";
  await writeDecided(api, { projectId, environmentId }, plan, async (write) => {
    await write();
    return "written";
  });
  return "set";
}

/**
 * Fills one environment with what the plan puts in it, each part after the
 * ones it needs: the app, its volume and its address, the dashboard, the
 * databases, the app's connection to them, then the variables AntelopeJS
 * Cloud decides, which need the addresses and the databases. Every step reads
 * the environment first, so a run on a half applied one creates only what is
 * missing. A step AntelopeJS Cloud refuses is recorded with its status and
 * error code and the steps that do not need it still run, unless the page
 * gives words to the refusal, which stops the run. The last step has
 * AntelopeJS Cloud build the environment when it never built its services,
 * and the others filled it all.
 *
 * @param environmentId The environment's id
 * @param name The environment's name
 * @throws The refusal of a token AntelopeJS Cloud refuses, of no answer, or
 * of a step whose refusal the page gives words to
 */
export async function convergeEnvironment(
  connection: ActiveConnection,
  projectId: string,
  environmentId: string,
  name: string,
  expected: Expected,
): Promise<RolloutItem[]> {
  const run: Run = {
    connection,
    projectId,
    environmentId,
    name,
    expected,
    items: [],
    failed: new Set(),
  };
  const { address, dashboard, storage } = expected;
  await step(
    run,
    "app",
    {},
    (api) => ensureApp(api, run),
    (outcome) => [{ step: "app", name, outcome }],
  );
  if (storage.kind === "local_disk") {
    await step(
      run,
      "storage",
      { needs: ["app"], named: VOLUME_REFUSALS },
      async (api) =>
        giveAppVolume(api, projectId, await freshEnvironment(api, run)),
      (outcome) => [storageItemOf(name, outcome, storage.key)],
    );
  }
  if (address.kind === "public") {
    await step(
      run,
      "address",
      { needs: ["app"], named: ADDRESS_REFUSALS },
      async (api) =>
        openEnvironment(
          api,
          projectId,
          await freshEnvironment(api, run),
          address.port,
        ),
      (outcome) => [
        outcome === "opened"
          ? { step: "address", name, outcome, port: address.port }
          : { step: "address", name, outcome },
      ],
    );
  }
  if (dashboard?.kind === "public") {
    await step(
      run,
      "dashboard",
      { named: DASHBOARD_REFUSALS },
      async (api) =>
        ensureDashboard(
          api,
          { projectId, repository: expected.repository, port: dashboard.port },
          await freshEnvironment(api, run),
        ),
      (outcome) => [{ step: "dashboard", name, outcome, port: dashboard.port }],
    );
  }
  await step(
    run,
    "resources",
    {},
    (api) => ensureResources(api, run),
    (outcome) => [{ step: "resources", name, outcome }],
  );
  await step(
    run,
    "connection",
    { needs: ["app", "resources"] },
    (api) => ensureConnection(api, run),
    (outcome) => [{ step: "connection", name, outcome }],
  );
  await step(
    run,
    "variables",
    {},
    (api) => inVariablesTurn(projectId, () => ensureVariables(api, run)),
    (outcome) => [{ step: "variables", name, outcome }],
  );
  await step(
    run,
    "deploy",
    { needs: FILLING_STEPS },
    (api) => deployEnvironment(api, projectId, environmentId, run.expected),
    (deployment) =>
      deployment === null ? [] : [deployItemOf(name, deployment)],
  );
  return run.items;
}
