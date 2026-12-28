import {
  CLIENT_IP_VARIABLE,
  DASHBOARD_VARIABLES,
  SETUP_TOKEN_VARIABLE,
} from "../dashboard/variables";
import { FILE_STORAGE_PACKAGE } from "../setup/storage";
import { variableKeySchema } from "./model";
import { moduleKeysOf, type ProjectConfig } from "./project-config";

const API_PACKAGE = "@antelopejs/api";
const DMS_PACKAGE = "@antelopejs/dms";
const AUTH_JWT_PACKAGE = "@antelopejs/auth-jwt";
const MODULE_PATH = /^modules\.([^.]+)\.config\.(.+)$/;
/** The header AntelopeJS Cloud's gateway overwrites with the client's address. */
const CLIENT_IP_HEADER = "X-Client-IP";
/**
 * A secret the API and the dashboard must hold the same value of: the
 * variables of one group get one generated value.
 */
type SharedGroup = "bootstrap" | "html_render";

const SHARED_GROUPS: readonly SharedGroup[] = ["bootstrap", "html_render"];

/**
 * What AntelopeJS Cloud can feed a config path with. A secret is one
 * service's own (`shared: null`), or one of a {@link SharedGroup}.
 */
type Decision =
  | { readonly kind: "app_address" }
  | { readonly kind: "dashboard_address" }
  | { readonly kind: "fixed"; readonly value: string }
  | { readonly kind: "secret"; readonly shared: SharedGroup | null }
  | { readonly kind: "volume_folder" };

/**
 * The config paths whose value AntelopeJS Cloud can decide, by the npm
 * package of the module they configure and the path below its `config`. A
 * secret is listed only when the project owns it: a signing secret nobody
 * else has to know. A credential of another service, an API key or an SMTP
 * password, is never generated, whatever its name.
 */
const DECIDED_PATHS: ReadonlyMap<
  string,
  ReadonlyMap<string, Decision>
> = new Map([
  [
    API_PACKAGE,
    new Map<string, Decision>([["publicBaseUrl", { kind: "app_address" }]]),
  ],
  [
    DMS_PACKAGE,
    new Map<string, Decision>([
      ["clientBaseUrl", { kind: "dashboard_address" }],
      ["auth.clientIpHeader", { kind: "fixed", value: CLIENT_IP_HEADER }],
      ["auth.jwtSecret", { kind: "secret", shared: null }],
      ["htmlRender.serviceSecret", { kind: "secret", shared: "html_render" }],
      ["frontend.bootstrapSecret", { kind: "secret", shared: "bootstrap" }],
    ]),
  ],
  [
    AUTH_JWT_PACKAGE,
    new Map<string, Decision>([["secret", { kind: "secret", shared: null }]]),
  ],
  [
    FILE_STORAGE_PACKAGE,
    new Map<string, Decision>([["storagePath", { kind: "volume_folder" }]]),
  ],
]);

function decisionOfPath(config: ProjectConfig, path: string): Decision | null {
  const match = MODULE_PATH.exec(path);
  if (!match) return null;
  const [, moduleKey, below] = match;
  const packageName = config.modules[moduleKey]?.package ?? "";
  return DECIDED_PATHS.get(packageName)?.get(below) ?? null;
}

function sameDecision(left: Decision, right: Decision): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * What AntelopeJS Cloud can set a variable to, from the config paths its
 * `envOverrides` entry feeds: `null` when a path is not one it decides, or
 * when the paths would take different values.
 */
function decisionOf(
  config: ProjectConfig,
  paths: readonly string[],
): Decision | null {
  const decisions = paths.map((path) => decisionOfPath(config, path));
  const [first] = decisions;
  if (!first) return null;
  return decisions.every(
    (decision) => decision !== null && sameDecision(decision, first),
  )
    ? first
    : null;
}

/** A service the plan sets values on, and where it answers. */
export interface DecidedService {
  readonly id: string;
  readonly name: string;
  /** Its address, `null` when the internet does not reach it. */
  readonly address: string | null;
}

/** What the plan of an environment is drawn from. */
export interface DecidedFacts {
  /** Its one app service, `null` when it runs none or several. */
  readonly app: DecidedService | null;
  /** Its dashboard, `null` when it runs none. */
  readonly dashboard: DecidedService | null;
  /** Whether the project builds a dashboard, so that one is to come where none runs. */
  readonly expectsDashboard: boolean;
  /** Where its app mounts its volume, `null` when it has none. */
  readonly appVolume: string | null;
  /** The `envOverrides` keys no service of it reads, so none is planned. */
  readonly unneeded: ReadonlySet<string>;
  /** What its services hold, as `<serviceId> <key>`. */
  readonly held: ReadonlySet<string>;
  /**
   * The variables the Resources page would add, as `<serviceId> <key>`: each
   * follows the connection string a database of the environment publishes.
   */
  readonly followable: ReadonlySet<string>;
}

/**
 * The value the plan gives a variable: a text everyone may read (`plain`), a
 * secret generated when the plan is applied, one value per `group`
 * (`secret`), or the setup token, generated then and shown once
 * (`setup_token`).
 */
type PlannedContent =
  | {
      readonly kind: "plain";
      readonly value: string;
      readonly from: "app_address" | "dashboard_address" | "fixed" | "volume";
    }
  | { readonly kind: "secret"; readonly group: string }
  | { readonly kind: "setup_token" };

/** A variable the plan sets on a service. */
export interface PlannedValue {
  readonly serviceId: string;
  readonly serviceName: string;
  readonly key: string;
  readonly content: PlannedContent;
}

/**
 * Why the plan leaves a missing variable to the person: AntelopeJS Cloud
 * cannot know its value (`yours`), a database of the environment publishes
 * it and the Resources page connects it (`resources`), the app or the
 * dashboard it is the address of has none yet, the other service already
 * holds the shared secret, whose value nobody can read back
 * (`shared_held`), the dashboard that shares it does not exist yet
 * (`dashboard_first`), or it names a folder of a persistent volume the app
 * has to be given first (`app_needs_volume`).
 */
export type LeftReason =
  | "yours"
  | "app_needs_volume"
  | "resources"
  | "app_has_no_address"
  | "dashboard_has_no_address"
  | "shared_held"
  | "dashboard_first";

/** A missing variable the plan does not set. */
export interface LeftValue {
  readonly serviceName: string;
  readonly key: string;
  readonly reason: LeftReason;
}

/** What AntelopeJS Cloud can decide for an environment, and what it cannot. */
export interface DecidedPlan {
  readonly sets: readonly PlannedValue[];
  readonly left: readonly LeftValue[];
}

/** A variable a service lacks, and what would decide it. */
interface Wanted {
  readonly service: DecidedService;
  readonly key: string;
  readonly decision: Decision | null;
}

function isHeld(
  { held }: DecidedFacts,
  service: DecidedService,
  key: string,
): boolean {
  return held.has(`${service.id} ${key}`);
}

function appWants(facts: DecidedFacts, config: ProjectConfig): Wanted[] {
  const { app } = facts;
  if (app === null) return [];
  return Object.entries(config.envOverrides).flatMap(([key, paths]) =>
    variableKeySchema.safeParse(key).success &&
    !facts.unneeded.has(key) &&
    !isHeld(facts, app, key)
      ? [{ service: app, key, decision: decisionOf(config, paths) }]
      : [],
  );
}

/**
 * What decides each variable of a dashboard: those it cannot start without,
 * then the header it reads the client's address from, which it runs without
 * and AntelopeJS Cloud's gateway sets all the same.
 */
const DASHBOARD_DECISIONS: readonly (readonly [string, Decision])[] = [
  [DASHBOARD_VARIABLES.apiBaseUrl, { kind: "app_address" }],
  [DASHBOARD_VARIABLES.clientBaseUrl, { kind: "dashboard_address" }],
  [DASHBOARD_VARIABLES.sessionSecret, { kind: "secret", shared: null }],
  [
    DASHBOARD_VARIABLES.bootstrapSecret,
    { kind: "secret", shared: "bootstrap" },
  ],
  [
    DASHBOARD_VARIABLES.htmlRenderSecret,
    { kind: "secret", shared: "html_render" },
  ],
  [CLIENT_IP_VARIABLE, { kind: "fixed", value: CLIENT_IP_HEADER }],
];

/**
 * The secrets of the project a service holds under `key`: variables that
 * have one in common hold the same value. None for a variable that carries
 * no such secret, such as an address or a credential of another service.
 */
export function secretGroupsOf(config: ProjectConfig, key: string): string[] {
  if (key === SETUP_TOKEN_VARIABLE) return [key];
  const ofDashboard = new Map(DASHBOARD_DECISIONS).get(key);
  const paths = new Map(Object.entries(config.envOverrides)).get(key) ?? [];
  const decisions = ofDashboard
    ? [ofDashboard]
    : paths.map((path) => decisionOfPath(config, path));
  return decisions.flatMap((decision) =>
    decision?.kind === "secret" ? [decision.shared ?? key] : [],
  );
}

function dashboardWants(facts: DecidedFacts): Wanted[] {
  const { dashboard } = facts;
  if (dashboard === null) return [];
  return DASHBOARD_DECISIONS.flatMap(([key, decision]) =>
    isHeld(facts, dashboard, key)
      ? []
      : [{ service: dashboard, key, decision }],
  );
}

function sharesIn(decision: Decision | null, group: SharedGroup): boolean {
  return decision?.kind === "secret" && decision.shared === group;
}

/**
 * Why the secret of `group` cannot be generated now, `null` when it can. It
 * is generated only for the app and the dashboard together: nobody can read
 * a secret back, so a value one of them got alone could never be given to
 * the other. One that holds it, a dashboard that does not run yet, or an app
 * no `envOverrides` entry hands it to, leaves it to the person.
 */
function sharedObstacle(
  facts: DecidedFacts,
  config: ProjectConfig,
  wanted: readonly Wanted[],
  group: SharedGroup,
): LeftReason | null {
  const { app, dashboard } = facts;
  const appHolds =
    app !== null &&
    Object.entries(config.envOverrides).some(
      ([key, paths]) =>
        isHeld(facts, app, key) && sharesIn(decisionOf(config, paths), group),
    );
  const dashboardHolds =
    dashboard !== null &&
    DASHBOARD_DECISIONS.some(
      ([key, decision]) =>
        sharesIn(decision, group) && isHeld(facts, dashboard, key),
    );
  if (appHolds || dashboardHolds) return "shared_held";
  if (dashboard === null) {
    return facts.expectsDashboard ? "dashboard_first" : "yours";
  }
  const sharers = new Set(
    wanted
      .filter(({ decision }) => sharesIn(decision, group))
      .map(({ service }) => service.id),
  );
  return app !== null && sharers.has(app.id) && sharers.has(dashboard.id)
    ? null
    : "yours";
}

/** Why each shared secret cannot be generated now, `null` for one that can. */
type SharedObstacles = ReadonlyMap<SharedGroup, LeftReason | null>;

type Planned =
  | { readonly content: PlannedContent }
  | { readonly reason: LeftReason };

function appAddress({ app }: DecidedFacts): Planned {
  return app?.address
    ? { content: { kind: "plain", value: app.address, from: "app_address" } }
    : { reason: "app_has_no_address" };
}

/**
 * The address of the dashboard. A project that builds none serves its
 * dashboard elsewhere: where is for the person to say.
 */
function dashboardAddress({
  dashboard,
  expectsDashboard,
}: DecidedFacts): Planned {
  if (dashboard?.address) {
    return {
      content: {
        kind: "plain",
        value: dashboard.address,
        from: "dashboard_address",
      },
    };
  }
  return {
    reason:
      dashboard === null && !expectsDashboard
        ? "yours"
        : "dashboard_has_no_address",
  };
}

function plannedFor(
  { service, key, decision }: Wanted,
  facts: DecidedFacts,
  shared: SharedObstacles,
): Planned {
  if (decision === null) {
    return {
      reason: facts.followable.has(`${service.id} ${key}`)
        ? "resources"
        : "yours",
    };
  }
  if (decision.kind === "app_address") return appAddress(facts);
  if (decision.kind === "dashboard_address") return dashboardAddress(facts);
  if (decision.kind === "volume_folder") {
    return facts.appVolume === null
      ? { reason: "app_needs_volume" }
      : { content: { kind: "plain", value: facts.appVolume, from: "volume" } };
  }
  if (decision.kind === "fixed") {
    return {
      content: { kind: "plain", value: decision.value, from: "fixed" },
    };
  }
  if (decision.shared === null) {
    return { content: { kind: "secret", group: `${service.id} ${key}` } };
  }
  const obstacle = shared.get(decision.shared) ?? null;
  return obstacle === null
    ? { content: { kind: "secret", group: decision.shared } }
    : { reason: obstacle };
}

/** The setup token of a DMS whose app does not hold one yet. */
function setupToken(
  facts: DecidedFacts,
  config: ProjectConfig,
): PlannedValue[] {
  const { app } = facts;
  const runsDms = moduleKeysOf(config, DMS_PACKAGE).length > 0;
  if (app === null || !runsDms || isHeld(facts, app, SETUP_TOKEN_VARIABLE)) {
    return [];
  }
  return [
    {
      serviceId: app.id,
      serviceName: app.name,
      key: SETUP_TOKEN_VARIABLE,
      content: { kind: "setup_token" },
    },
  ];
}

/**
 * What AntelopeJS Cloud can decide for an environment: for each variable its
 * app lacks among the project's `envOverrides`, and each one its dashboard
 * lacks among those a dashboard reads, the value to set, or why it is left
 * to the person. A variable a service holds is never in the plan. The setup
 * token comes last, so that it is generated only once the rest is set.
 */
export function planDecided(
  facts: DecidedFacts,
  config: ProjectConfig,
): DecidedPlan {
  const wants = [...appWants(facts, config), ...dashboardWants(facts)];
  const shared: SharedObstacles = new Map(
    SHARED_GROUPS.map((group) => [
      group,
      sharedObstacle(facts, config, wants, group),
    ]),
  );
  const sets: PlannedValue[] = [];
  const left: LeftValue[] = [];
  for (const wanted of wants) {
    const { service, key } = wanted;
    const planned = plannedFor(wanted, facts, shared);
    if ("content" in planned) {
      sets.push({
        serviceId: service.id,
        serviceName: service.name,
        key,
        content: planned.content,
      });
    } else {
      left.push({ serviceName: service.name, key, reason: planned.reason });
    }
  }
  return { sets: [...sets, ...setupToken(facts, config)], left };
}
