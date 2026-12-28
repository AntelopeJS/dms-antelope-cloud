import {
  type CloudApi,
  CloudApiError,
  type EnvironmentDetail,
  type EnvironmentResource,
  type EnvironmentVariable,
  type ResourcePlan,
} from "@antelopejs/cloud-sdk";
import {
  CLIENT_IP_VARIABLE,
  DASHBOARD_KEYS,
  SETUP_TOKEN_VARIABLE,
} from "../dashboard/variables";
import {
  type DashboardBuild,
  readDashboardBuild,
} from "../dashboard/dockerfile";
import { type AppAddress, appAddressOf } from "../environments/address";
import { environmentLabel } from "../environments/pipeline";
import {
  APP_SERVICE,
  appOf,
  DASHBOARD_SERVICE,
  type ProjectHosts,
  rolesAmong,
  type ServiceRoles,
  serviceAddress,
} from "../environments/roles";
import { type Database, plannedConnections } from "../resources/connect";
import { readProjectModules } from "../resources/modules";
import {
  type DecidedFacts,
  type DecidedPlan,
  type DecidedService,
  type LeftReason,
  type PlannedValue,
  planDecided,
} from "../variables/decided";
import {
  type ProjectConfig,
  readProjectConfig,
  unneededVariables,
} from "../variables/project-config";
import { volumeOf } from "../variables/read";
import { type AppStorage, appStorageOf } from "./storage";
import { FILES_VOLUME } from "./volume";

/**
 * Where the value of a variable an environment lacks comes from: the module
 * generates it (`generated`), it follows what a database publishes
 * (`reference`), it is the public address of the app or the dashboard
 * (`address`), a folder of the app's volume (`volume`), a fixed text
 * (`fixed`), or only the person knows it (`yours`). A secret the app and the
 * dashboard share, which one of them holds and the other lacks, is `held`:
 * nobody can read it back to give it to the other, so the person removes it
 * where it is held and the apply generates both.
 */
export type VariableSource =
  | "generated"
  | "reference"
  | "address"
  | "volume"
  | "fixed"
  | "held"
  | "yours";

/**
 * Something the plan puts in an environment that AntelopeJS Cloud does not
 * hold there: a service, the public address or the volume of one, a database,
 * or a variable; or the environment itself, which the project does not have.
 */
export type EnvironmentLack =
  | { readonly kind: "environment" }
  | { readonly kind: "app" }
  | { readonly kind: "app_address" }
  | { readonly kind: "app_volume" }
  | { readonly kind: "dashboard" }
  | { readonly kind: "dashboard_address" }
  | {
      readonly kind: "resource";
      readonly label: string;
      readonly module: string;
    }
  | {
      readonly kind: "variable";
      readonly serviceName: string;
      readonly key: string;
      readonly source: VariableSource;
    };

/**
 * What the plan expects each environment it fills to hold, as the project's
 * work tree and its config say.
 */
export interface Expected {
  /** The repository the app and the dashboard build from, as `owner/name`. */
  readonly repository: string;
  /** The address the config lets the app have. */
  readonly address: AppAddress;
  /** How the dashboard is built, `null` for a project without one. */
  readonly dashboard: DashboardBuild | null;
  /** What the app keeps its files on. */
  readonly storage: AppStorage;
  /** The npm packages of the project's modules, which decide the databases. */
  readonly packages: readonly string[];
  readonly config: ProjectConfig;
}

/** What the plan expects, read from the project's config and its work tree. */
export async function readExpected(repository: string): Promise<Expected> {
  const [config, dashboard, modules] = await Promise.all([
    readProjectConfig(),
    readDashboardBuild(),
    readProjectModules().catch(() => ({ packages: [] })),
  ]);
  return {
    repository,
    address: appAddressOf(config),
    dashboard,
    storage: appStorageOf(config),
    packages: modules.packages,
    config,
  };
}

/**
 * Whether the lack stops the environment from starting or answering: all but
 * a variable only the person can give, which the project's file may well
 * default. A shared secret that only one of the app and the dashboard holds
 * stops it: the other cannot start or reach it.
 */
function isBlocking(lack: EnvironmentLack): boolean {
  return lack.kind !== "variable" || lack.source !== "yours";
}

/** The lacks that stop the environment, among `lacks`. */
export function blocking(
  lacks: readonly EnvironmentLack[],
): readonly EnvironmentLack[] {
  return lacks.filter(isBlocking);
}

const TO_COME = "to-come";

type ProjectEnvironment = ProjectHosts["environments"][number];

/** What AntelopeJS Cloud holds for one environment: the parts the plan is compared with. */
interface EnvironmentState {
  readonly project: ProjectHosts;
  readonly environment: ProjectEnvironment;
  readonly resources: readonly EnvironmentResource[];
  readonly variables: readonly EnvironmentVariable[];
  readonly roles: ServiceRoles;
  /** What applying the project's modules creates, `null` for none to apply. */
  readonly plan: ResourcePlan | null;
  /** Where its one app mounts its volume, `null` for none, or no app. */
  readonly appVolume: string | null;
  /** The `envOverrides` keys no service of it reads. */
  readonly unneeded: ReadonlySet<string>;
  /** The branch it builds, `null` when it builds none. */
  readonly branch: string | null;
  /** Whether a service that builds from the repository has no revision: AntelopeJS Cloud never deployed it. */
  readonly undeployed: boolean;
}

function expectsDashboard({ dashboard }: Expected): boolean {
  return dashboard?.kind === "public";
}

/**
 * A project and its environments as AntelopeJS Cloud holds them now, read
 * once for every environment one request looks at. A write to the project
 * makes it out of date.
 */
interface ProjectReading {
  readonly projectId: string;
  readonly environments: readonly EnvironmentDetail[];
  /** The answer to the read of the project: its failure fails the read of an environment. */
  readonly project: PromiseSettledResult<ProjectHosts>;
}

/**
 * Reads the project and the list of its environments at the same time.
 *
 * @throws The `CloudApiError` of a list AntelopeJS Cloud does not answer
 */
export async function readProjectNow(
  api: CloudApi,
  projectId: string,
): Promise<ProjectReading> {
  const [project, environments] = await Promise.allSettled([
    api.readProject(projectId),
    api.environments.list(projectId),
  ]);
  if (environments.status === "rejected") throw environments.reason;
  return { projectId, project, environments: environments.value };
}

/**
 * Reads what AntelopeJS Cloud holds for the environment `environmentId` of
 * the project `reading` is of, and for no other: its services, databases,
 * variables and the databases its modules would add.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer, the
 * one of the project included, or of an environment the project lacks
 */
export async function readEnvironmentState(
  api: CloudApi,
  reading: ProjectReading,
  environmentId: string,
  expected: Expected,
): Promise<EnvironmentState> {
  const { projectId } = reading;
  if (reading.project.status === "rejected") throw reading.project.reason;
  const project = reading.project.value;
  const environment = project.environments.find(
    ({ id }) => id === environmentId,
  );
  const detail = reading.environments.find(({ id }) => id === environmentId);
  if (!environment || !detail) {
    throw new CloudApiError(404, "cloud.errors.project.unknown_environment");
  }
  const [{ resources }, { variables }, plan] = await Promise.all([
    api.environmentResources(projectId, environmentId),
    api.listVariables(projectId, environmentId),
    expected.packages.length === 0
      ? null
      : api.planResources(projectId, environmentId, expected.packages),
  ]);
  const roles = await rolesAmong(
    api,
    environment.services,
    new Set(resources.map(({ serviceId }) => serviceId)),
  );
  const app = appOf(roles);
  const { storage } = expected;
  const appVolume =
    storage.kind === "local_disk" ? await volumeOf(api, app) : null;
  const unneeded = unneededVariables(expected.config, detail.branch);
  const undeployed = detail.services.some(
    ({ id, servingRevisionId, targetRevisionId }) =>
      !roles.databases.has(id) &&
      servingRevisionId === null &&
      targetRevisionId === null,
  );
  return {
    project,
    environment,
    resources,
    variables,
    roles,
    plan,
    appVolume,
    branch: detail.branch,
    undeployed,
    unneeded,
  };
}

function serviceOf(
  { project, environment }: EnvironmentState,
  id: string,
): DecidedService | null {
  const service = environment.services.find((one) => one.id === id);
  return service
    ? {
        id: service.id,
        name: service.name,
        address: serviceAddress(project, environment.id, service.id),
      }
    : null;
}

function toCome(name: string): DecidedService {
  return { id: `${TO_COME}:${name}`, name, address: null };
}

/**
 * The databases the plan is about to create, as a connection names them: the
 * service they will be is not one yet.
 */
function plannedDatabases({ plan }: EnvironmentState): Database[] {
  return (plan?.create ?? []).map(({ module, label, connectionVariable }) => ({
    serviceId: `${TO_COME}:${module}`,
    label,
    connectionVariable,
    module,
  }));
}

interface DecidedRead {
  readonly facts: DecidedFacts;
  /** The service the plan sets the app's variables on, `null` for none or several. */
  readonly app: DecidedService | null;
  readonly dashboard: DecidedService | null;
}

/**
 * What the plan of decided values is drawn from, for the services the
 * environment runs and, with `comes`, for the app, the dashboard and the
 * databases the plan is about to create, which hold nothing yet.
 */
function decidedRead(
  state: EnvironmentState,
  expected: Expected,
  comes: boolean,
): DecidedRead {
  const { roles, variables } = state;
  const wantsDashboard = expectsDashboard(expected);
  const runningApp =
    roles.apps.length === 1 ? serviceOf(state, roles.apps[0]) : null;
  const app =
    runningApp ??
    (comes && roles.apps.length === 0 ? toCome(APP_SERVICE) : null);
  const runningDashboard =
    roles.dashboard === null ? null : serviceOf(state, roles.dashboard);
  const dashboard =
    runningDashboard ??
    (comes && wantsDashboard ? toCome(DASHBOARD_SERVICE) : null);
  const databases = [
    ...state.resources,
    ...(comes ? plannedDatabases(state) : []),
  ];
  const { missing } = plannedConnections(
    {
      resources: databases,
      serviceIds: app === null ? [] : [app.id],
      variables,
    },
    expected.config,
  );
  const appVolume =
    runningApp === null &&
    app !== null &&
    expected.storage.kind === "local_disk"
      ? FILES_VOLUME.mountPath
      : state.appVolume;
  return {
    app,
    dashboard,
    facts: {
      app,
      dashboard,
      expectsDashboard: wantsDashboard,
      appVolume,
      unneeded: state.unneeded,
      held: new Set(
        variables.map(({ serviceId, key }) => `${serviceId} ${key}`),
      ),
      followable: new Set(
        missing.map(({ serviceId, variable }) => `${serviceId} ${variable}`),
      ),
    },
  };
}

/**
 * The values AntelopeJS Cloud can decide for the services the environment
 * runs, as the Variables page would set them now, the setup token of a DMS
 * whose app lacks one included: it is sent as a secret, which AntelopeJS
 * Cloud adds to the console's link that creates the admin account.
 */
export function decidedValuesOf(
  state: EnvironmentState,
  expected: Expected,
): DecidedPlan {
  return planDecided(
    decidedRead(state, expected, false).facts,
    expected.config,
  );
}

const CONTENT_SOURCES = {
  app_address: "address",
  dashboard_address: "address",
  fixed: "fixed",
  volume: "volume",
} as const satisfies Record<
  Extract<PlannedValue["content"], { kind: "plain" }>["from"],
  VariableSource
>;

function sourceOfContent(content: PlannedValue["content"]): VariableSource {
  return content.kind === "plain" ? CONTENT_SOURCES[content.from] : "generated";
}

const REASON_SOURCES = {
  yours: "yours",
  app_needs_volume: "volume",
  resources: "reference",
  app_has_no_address: "address",
  dashboard_has_no_address: "address",
  shared_held: "held",
  dashboard_first: "generated",
} as const satisfies Record<LeftReason, VariableSource>;

const DASHBOARD_ORDER: readonly string[] = [
  ...DASHBOARD_KEYS,
  CLIENT_IP_VARIABLE,
];

function variableLacks(
  state: EnvironmentState,
  expected: Expected,
): EnvironmentLack[] {
  const { facts, dashboard } = decidedRead(state, expected, true);
  const { sets, left } = planDecided(facts, expected.config);
  const lacks = [
    ...sets.map(({ serviceName, key, content }) => ({
      kind: "variable" as const,
      serviceName,
      key,
      source: sourceOfContent(content),
    })),
    ...left.map(({ serviceName, key, reason }) => ({
      kind: "variable" as const,
      serviceName,
      key,
      source: REASON_SOURCES[reason],
    })),
  ];
  const declared = [
    ...Object.keys(expected.config.envOverrides),
    SETUP_TOKEN_VARIABLE,
  ];
  const rank = ({ serviceName, key }: (typeof lacks)[number]): number[] =>
    serviceName === dashboard?.name
      ? [1, DASHBOARD_ORDER.indexOf(key)]
      : [0, declared.indexOf(key)];
  return lacks.sort((first, second) => {
    const [firstRole, firstAt] = rank(first);
    const [secondRole, secondAt] = rank(second);
    return firstRole - secondRole || firstAt - secondAt;
  });
}

function serviceLacks(
  state: EnvironmentState,
  expected: Expected,
): EnvironmentLack[] {
  const { roles, project, environment } = state;
  const lacks: EnvironmentLack[] = [];
  const app = appOf(roles);
  if (roles.apps.length === 0) lacks.push({ kind: "app" });
  if (app !== null) {
    if (
      expected.address.kind === "public" &&
      serviceAddress(project, environment.id, app) === null
    ) {
      lacks.push({ kind: "app_address" });
    }
    if (expected.storage.kind === "local_disk" && state.appVolume === null) {
      lacks.push({ kind: "app_volume" });
    }
  }
  if (expectsDashboard(expected)) {
    if (roles.dashboard === null) {
      lacks.push({ kind: "dashboard" });
    } else if (
      serviceAddress(project, environment.id, roles.dashboard) === null
    ) {
      lacks.push({ kind: "dashboard_address" });
    }
  }
  return lacks;
}

/**
 * What the plan puts in an environment that AntelopeJS Cloud does not hold
 * there, in the order the apply creates it: its app and dashboard, their
 * addresses and the app's volume, the databases its modules need, then the
 * variables with where each value comes from. Only the environment's own
 * services, databases and variables are counted.
 */
function lacksOf(
  state: EnvironmentState,
  expected: Expected,
): EnvironmentLack[] {
  return [
    ...serviceLacks(state, expected),
    ...(state.plan?.create ?? []).map(
      ({ label, version, module }): EnvironmentLack => ({
        kind: "resource",
        label: `${label} ${version}`,
        module,
      }),
    ),
    ...variableLacks(state, expected),
  ];
}

/** What the plan reads of one environment: what it lacks, and whether AntelopeJS Cloud built it. */
export interface EnvironmentReading {
  readonly lacks: EnvironmentLack[];
  /** The branch it builds, `null` when it builds none. */
  readonly branch: string | null;
  /** Whether a service that builds from the repository has no revision: AntelopeJS Cloud never deployed it. */
  readonly undeployed: boolean;
}

/**
 * Reads what the environment `environmentId` of the project `reading` is of
 * still lacks of what the plan puts there, and whether AntelopeJS Cloud ever
 * built its services.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer
 */
export async function readEnvironment(
  api: CloudApi,
  reading: ProjectReading,
  environmentId: string,
  expected: Expected,
): Promise<EnvironmentReading> {
  const state = await readEnvironmentState(
    api,
    reading,
    environmentId,
    expected,
  );
  return {
    lacks: lacksOf(state, expected),
    branch: state.branch,
    undeployed: state.undeployed,
  };
}

/**
 * Reads the project, then what its environment `environmentId` still lacks of
 * what the plan puts there.
 *
 * @throws The `CloudApiError` of a read AntelopeJS Cloud does not answer
 */
export async function readEnvironmentLacks(
  api: CloudApi,
  projectId: string,
  environmentId: string,
  expected: Expected,
): Promise<EnvironmentLack[]> {
  const reading = await readProjectNow(api, projectId);
  return (await readEnvironment(api, reading, environmentId, expected)).lacks;
}

const SOURCE_TEXTS = {
  generated: "Generated secret",
  reference: "Follows its database",
  address: "Public address",
  volume: "Folder on the volume",
  fixed: "Fixed value",
  held: "The other service holds it: remove it on Variables, then apply again",
  yours: "You set it",
} as const satisfies Record<VariableSource, string>;

/** How a page says where the value of a lacking variable comes from. */
export function sourceText(source: VariableSource): string {
  return SOURCE_TEXTS[source];
}

/** What a lack is, in a few words that follow "lacks": "its app", "MONGO_URL of the app". */
export function lackSentence(lack: EnvironmentLack): string {
  switch (lack.kind) {
    case "environment":
      return "the environment itself";
    case "app":
      return "its app";
    case "app_address":
      return "the app's public address";
    case "app_volume":
      return "the app's volume";
    case "dashboard":
      return "its dashboard";
    case "dashboard_address":
      return "the dashboard's public address";
    case "resource":
      return `its ${lack.label}`;
    case "variable":
      return lack.source === "held"
        ? `${lack.key} of the ${lack.serviceName}, a secret the other service holds: remove its value on the Variables page, then apply the plan to generate both`
        : `${lack.key} of the ${lack.serviceName}`;
  }
}

/** How an environment the plan names and the project does not have reads. */
export const MISSING_ENVIRONMENT: EnvironmentReading = {
  lacks: [{ kind: "environment" }],
  branch: null,
  undeployed: false,
};

/** What an environment lacks, by its name. */
export interface EnvironmentLacks {
  readonly name: string;
  readonly lacks: readonly EnvironmentLack[];
}

/** `a`, `a and b`, `a, b and c`. */
function listed(parts: readonly string[]): string {
  const last = parts[parts.length - 1];
  return parts.length < 2
    ? (last ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * That the project does not have an environment of the plan. An apply creates
 * a stage, and never Production.
 */
function absentText(name: string): string {
  const label = environmentLabel(name);
  return name === "production"
    ? `${label} does not exist in this project: create it on the Environments page.`
    : `${label} does not exist in this project.`;
}

/**
 * What the environments lack that stops them, in a sentence such as
 * "Production lacks its app, its MongoDB 8.0 and 5 variables." The variables
 * are counted: the plan names each one.
 */
export function lacksText(environments: readonly EnvironmentLacks[]): string {
  return environments
    .map(({ name, lacks }) =>
      lacks.some(({ kind }) => kind === "environment")
        ? absentText(name)
        : `${environmentLabel(name)} lacks ${lacksSummary(lacks)}.`,
    )
    .join(" ");
}

/**
 * What an environment lacks, its services and databases named and its
 * variables counted: "its app, its MongoDB 8.0 and 5 variables".
 */
export function lacksSummary(lacks: readonly EnvironmentLack[]): string {
  const parts = lacks
    .filter(({ kind }) => kind !== "variable")
    .map(lackSentence);
  const variables = lacks.filter(({ kind }) => kind === "variable").length;
  if (variables > 0) {
    parts.push(variables === 1 ? "1 variable" : `${variables} variables`);
  }
  return listed(parts);
}
