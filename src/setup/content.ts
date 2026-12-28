import type {
  BannerButtonAction,
  BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type { Tone } from "@antelopejs/interface-dms/base/types/tone";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { connectionBanner } from "../connection/content";
import {
  DASHBOARD_DOCKERFILE,
  type DashboardBuild,
} from "../dashboard/dockerfile";
import type { AppAddress } from "../environments/address";
import { defaultBranch, environmentLabel } from "../environments/pipeline";
import { modulePageSlug, SETUP_PAGE_SLUG } from "../pages/slugs";
import type { ApplyItem } from "./apply";
import { failuresOf, storageItemsOf } from "./items";
import { lacksText } from "./lacks-text";
import {
  failureText,
  deployItems,
  unconfirmedText,
  lackItems,
  repositoryDiffersStep,
  unfinishedStep,
} from "./progress-content";
import {
  currentStep,
  type SetupFacts,
  type SetupState,
  type SetupStep,
  type StepStatus,
} from "./steps";
import { servicesPlanOf } from "./rollout";
import { type AppStorage, notesOf, plannedNotes, storageItem } from "./storage";
import type { ExtraStage, StoredSetup } from "./store";

/** The routes of the First-run setup page, relative to it. */
export const SETUP_ROUTES = {
  steps: "/steps",
  step: "/step",
  state: "/state",
  plan: "/plan",
  remote: "/remote",
  repository: "/repository",
  newProjectDialog: "/new-project-dialog",
  existingProjectDialog: "/existing-project-dialog",
  stagesDialog: "/stages-dialog",
  planNewProject: "/plan/new-project",
  planExistingProject: "/plan/existing-project",
  planStages: "/plan/stages",
  apply: "/apply",
} as const;

/** A route of the First-run setup page. */
export type SetupRoute = (typeof SETUP_ROUTES)[keyof typeof SETUP_ROUTES];

/** The URL of a First-run setup page route, as a block or a button names it. */
export function setupRoute(route: SetupRoute): string {
  return pageRoutePath(SETUP_PAGE_SLUG, route);
}

const STATUSES = {
  done: { value: "Done", tone: "success" },
  current: { value: "Now", tone: "primary" },
  blocked: { value: "Waiting", tone: "neutral" },
} as const satisfies Record<StepStatus, { value: string; tone: Tone }>;

/** The six steps as the page lists them: where each stands, and what it holds. */
export function stepItems(steps: readonly SetupStep[]): KeyValueListItem[] {
  return steps.map(({ id, label, status, summary }, index) => ({
    id,
    label: `${index + 1} · ${label}`,
    type: "status",
    ...STATUSES[status],
    detail: summary,
  }));
}

function post(
  route: SetupRoute,
  successMessage: string,
): BannerButtonAction["target"] {
  return {
    type: "api",
    url: setupRoute(route),
    method: "POST",
    successMessage,
  };
}

const APPLY: BannerButtonAction = {
  label: "Apply plan",
  icon: "i-ph-check",
  target: {
    type: "api",
    url: setupRoute(SETUP_ROUTES.apply),
    method: "POST",
    successMessage: "Plan applied",
    redirect: modulePageSlug("overview"),
  },
  confirm: {
    title: "Apply the plan?",
    description:
      "AntelopeJS Cloud creates what the plan lists. Running it again creates only what is missing.",
    icon: "i-ph-check",
    confirmLabel: "Apply plan",
  },
};

const PROJECT_STEP: BannerContent = {
  tone: "primary",
  icon: "i-ph-folder-simple",
  title: "Choose the project",
  description:
    "Create a project, or link one this workspace has. Nothing is created on AntelopeJS Cloud before you apply the plan.",
  actions: [
    {
      label: "Create a project",
      icon: "i-ph-plus",
      target: post(SETUP_ROUTES.planNewProject, "Project planned"),
      confirm: { from: setupRoute(SETUP_ROUTES.newProjectDialog) },
    },
    {
      label: "Link an existing project",
      icon: "i-ph-link",
      color: "neutral",
      target: post(SETUP_ROUTES.planExistingProject, "Project planned"),
      confirm: { from: setupRoute(SETUP_ROUTES.existingProjectDialog) },
    },
  ],
};

const CHOOSE_STAGES: BannerButtonAction = {
  label: "Choose environments",
  icon: "i-ph-stack",
  color: "neutral",
  target: post(SETUP_ROUTES.planStages, "Environments planned"),
  confirm: { from: setupRoute(SETUP_ROUTES.stagesDialog) },
};

const PLAN_STEP: BannerContent = {
  tone: "primary",
  icon: "i-ph-list-checks",
  title: "Review the plan, then apply it",
  description:
    "Production comes with the project. Add the stages a version goes through before it, then apply.",
  actions: [CHOOSE_STAGES, APPLY],
};

/** The plan's two actions once it was applied and AntelopeJS Cloud still lacks some of it. */
const UNFINISHED_ACTIONS: BannerButtonAction[] = [
  CHOOSE_STAGES,
  { ...APPLY, label: "Apply again" },
];

/**
 * The plan step after an apply stopped because AntelopeJS Cloud cannot see
 * the repository: what to do about it, with the plan's two actions.
 */
function repositoryNotVisibleStep(repository: string): BannerContent {
  return {
    tone: "warning",
    icon: "i-ph-warning",
    title: `AntelopeJS Cloud can't see ${repository}`,
    description:
      "The last apply stopped there and created nothing. In AntelopeJS Cloud, open the workspace settings, then GitHub: install the AntelopeJS Cloud GitHub App on the repository, or add the repository to the installation the workspace has. Then apply the plan again.",
    actions: PLAN_STEP.actions,
  };
}

/**
 * That the plan of the workspace has no room for the stages `notOnPlan`, among
 * the `chosen` ones. Production receives publishes only when no stage exists.
 */
function notOnPlanText(
  notOnPlan: readonly string[],
  chosen: readonly string[],
): string {
  const refusal = `${notOnPlan.map(environmentLabel).join(" and ")} ${notOnPlan.length === 1 ? "is" : "are"} not on your plan: it includes no more environments.`;
  return notOnPlan.length === chosen.length
    ? `${refusal} Production receives publishes directly.`
    : refusal;
}

/** Why the app of a planned project gets no address. */
type Unopened = Exclude<AppAddress["kind"], "public">;

const UNOPENED = {
  no_port: {
    value: "No port found",
    detail:
      "antelope.config.ts gives @antelopejs/api no http server with a port, so the app gets no address. Add one, then apply the plan.",
    note: "The app has no address yet: antelope.config.ts gives @antelopejs/api no http server with a port. Add one and apply the plan again.",
  },
  port_out_of_range: {
    value: "Port out of range",
    detail:
      "AntelopeJS Cloud runs apps on ports 1024 to 65535, so the app gets no address. Change the API's port in antelope.config.ts, then apply the plan.",
    note: "The app has no address yet: AntelopeJS Cloud runs apps on ports 1024 to 65535. Change the API's port in antelope.config.ts and apply the plan again.",
  },
} as const satisfies Record<
  Unopened,
  { value: string; detail: string; note: string }
>;

function dashboardNote(port: number): string {
  return `The dashboard was not created: ${DASHBOARD_DOCKERFILE} exposes port ${port}, and AntelopeJS Cloud runs services on ports 1024 to 65535. Change its EXPOSE and apply the plan again.`;
}

/** What an applied plan could not give the project it created. */
interface Unreached {
  /** The stages the plan of the workspace has no room for, among the `chosen` ones. */
  readonly notOnPlan: readonly string[];
  readonly chosen: readonly string[];
  /** Why the app has no address, `undefined` when it has one or the plan gives none. */
  readonly unopened?: Unopened;
  /** The port the dashboard's Dockerfile exposes, which AntelopeJS Cloud runs no service on. */
  readonly dashboardPort?: number;
  /** Why the app's files have no volume to go to, in sentences. */
  readonly storageNotes?: readonly string[];
}

/**
 * What an applied plan left out, in sentences: the stages the plan has no
 * room for, why the app has no address, and why the dashboard was not
 * created. `undefined` when it left nothing out.
 */
function leftOut({
  notOnPlan,
  chosen,
  unopened,
  dashboardPort,
  storageNotes = [],
}: Unreached): string | undefined {
  const notes = [
    ...(notOnPlan.length === 0 ? [] : [notOnPlanText(notOnPlan, chosen)]),
    ...(unopened === undefined ? [] : [UNOPENED[unopened].note]),
    ...(dashboardPort === undefined ? [] : [dashboardNote(dashboardPort)]),
    ...storageNotes,
  ];
  return notes.length === 0 ? undefined : notes.join(" ");
}

/** What a plan gives the project it creates beside its environments. */
interface Planned {
  /** `null` for a project the plan links. */
  readonly address: AppAddress | null;
  /** `null` without a dashboard to build, or for a project the plan links. */
  readonly dashboard: DashboardBuild | null;
  /** `null` for a project the plan links. */
  readonly storage: AppStorage | null;
}

function unreachedOf({
  address,
  dashboard,
  storage,
}: Planned): Omit<Unreached, "notOnPlan" | "chosen"> {
  return {
    unopened:
      address === null || address.kind === "public" ? undefined : address.kind,
    dashboardPort:
      dashboard?.kind === "port_out_of_range" ? dashboard.port : undefined,
    storageNotes: plannedNotes(storage),
  };
}

const PRODUCTION = "production";

const PUBLISH_NEXT =
  "Applying the plan publishes no version: publish one from Unpublished changes, then promote it from the Environments page.";

function readyText({ address, dashboard }: Planned): string {
  if (dashboard?.kind === "public") {
    return `Its environments exist and build from the repository, the app and the dashboard each on their own address. ${PUBLISH_NEXT} Once Production is live, open its app in the AntelopeJS Cloud console and choose Create the admin account: its link carries the setup token the DMS asks for.`;
  }
  return address === null
    ? `Its environments exist and build from the repository. ${PUBLISH_NEXT}`
    : `Its environments exist and build from the repository, each on its own address. ${PUBLISH_NEXT}`;
}

function doneStep(
  slug: string,
  setup: Pick<StoredSetup, "environments" | "notOnPlan"> | undefined,
  planned: Planned,
): BannerContent {
  const left = leftOut({
    notOnPlan: setup?.notOnPlan ?? [],
    chosen: setup?.environments ?? [],
    ...unreachedOf(planned),
  });
  return {
    tone: "success",
    icon: "i-ph-check-circle",
    title: `${slug} is ready on AntelopeJS Cloud`,
    description: left ?? readyText(planned),
    actions: [{ label: "Open Overview", to: modulePageSlug("overview") }],
  };
}

/** What the apply answers: what each step did and, as a `warning` the DMS form shows instead of its success toast, what the plan left out. */
export interface ApplyAnswer {
  checklist: ApplyItem[];
  warning?: string;
}

/**
 * The apply's answer, with a `warning` when the plan leaves out stages,
 * gives the app no address or creates no dashboard.
 */
export function applyAnswer(checklist: ApplyItem[]): ApplyAnswer {
  const stages = checklist.flatMap((item) =>
    item.step === "environment" && item.name !== PRODUCTION ? [item] : [],
  );
  const chosen = stages.map(({ name }) => name);
  const notOnPlan = stages.flatMap(({ name, outcome }) =>
    outcome === "not_on_plan" ? [name] : [],
  );
  const [unopened] = checklist.flatMap((item) =>
    item.step === "address" &&
    (item.outcome === "no_port" || item.outcome === "port_out_of_range")
      ? [item.outcome]
      : [],
  );
  const [dashboardPort] = checklist.flatMap((item) =>
    item.step === "dashboard" && item.outcome === "port_out_of_range"
      ? [item.port]
      : [],
  );
  const storageNotes = notesOf(storageItemsOf(checklist));
  const lacking = checklist.flatMap((item) =>
    item.step === "remaining" && item.outcome === "lacks"
      ? [{ name: item.name, lacks: item.lacks }]
      : [],
  );
  const unconfirmed = checklist.flatMap((item) =>
    item.step === "remaining" && item.outcome === "unconfirmed"
      ? [unconfirmedText(item)]
      : [],
  );
  const notes = [
    ...failuresOf(checklist).map(failureText),
    ...(lacking.length === 0 ? [] : [lacksText(lacking)]),
    ...unconfirmed,
    leftOut({ notOnPlan, chosen, unopened, dashboardPort, storageNotes }),
  ].filter((note) => note !== undefined);
  return notes.length === 0
    ? { checklist }
    : { checklist, warning: notes.join(" ") };
}

/**
 * The address and the dashboard a plan gives the project it creates: both
 * `null` for a project it links, which keeps the services it has.
 */
function fillsEnvironments({
  facts,
  setup,
}: Pick<SetupState, "facts" | "setup">): boolean {
  const managed =
    facts.connection.state === "connected" && facts.connection.managed;
  return servicesPlanOf(setup?.project, managed) !== "keep";
}

function plannedOf(state: Pick<SetupState, "facts" | "setup">): Planned {
  const { facts } = state;
  return fillsEnvironments(state)
    ? {
        address: facts.address,
        dashboard: facts.dashboard,
        storage: facts.storage,
      }
    : { address: null, dashboard: null, storage: null };
}

/** The call to action of the step to do now, `null` when the page shows it otherwise. */
export function stepBanner({
  facts,
  setup,
  steps,
}: SetupState): BannerContent | null {
  const step = currentStep(steps);
  if (step === "connect") {
    return connectionBanner(
      facts.connection,
      facts.revoked ? "revoked" : undefined,
    );
  }
  if (step === "project") return PROJECT_STEP;
  if (step === "repository" && facts.repositoryLink.kind === "differs") {
    return repositoryDiffersStep(
      facts.repositoryLink.linked,
      facts.repository.remote?.label ?? "this repository",
    );
  }
  if (step === "plan") {
    return setup?.repositoryNotVisible
      ? repositoryNotVisibleStep(
          facts.repository.remote?.label ?? "this repository",
        )
      : (unfinishedStep(facts, setup, UNFINISHED_ACTIONS) ?? PLAN_STEP);
  }
  if (step === "done" && facts.project) {
    return doneStep(facts.project.slug, setup, plannedOf({ facts, setup }));
  }
  return null;
}

function addressItem(address: AppAddress): KeyValueListItem {
  if (address.kind === "public") {
    return {
      id: "address",
      label: "Address",
      value: `Public on port ${address.port}`,
      detail:
        "The port of the API in antelope.config.ts. The app of each environment answers on its own address, open to the internet.",
    };
  }
  const { value, detail } = UNOPENED[address.kind];
  return {
    id: "address",
    label: "Address",
    value,
    type: "status",
    tone: "warning",
    detail,
  };
}

function dashboardItem(dashboard: DashboardBuild): KeyValueListItem {
  if (dashboard.kind === "public") {
    return {
      id: "dashboard",
      label: "Dashboard",
      value: `Public on port ${dashboard.port}`,
      detail: `Built by ${DASHBOARD_DOCKERFILE} as a second service of each environment, on its own address, open to the internet.`,
    };
  }
  return {
    id: "dashboard",
    label: "Dashboard",
    value: "Port out of range",
    type: "status",
    tone: "warning",
    detail: `${DASHBOARD_DOCKERFILE} exposes port ${dashboard.port}. AntelopeJS Cloud runs services on ports 1024 to 65535, so no dashboard is created. Change its EXPOSE, then apply the plan.`,
  };
}

function stageItem(
  stage: ExtraStage,
  notOnPlan: readonly ExtraStage[],
  fills: boolean,
): KeyValueListItem {
  const label = environmentLabel(stage);
  if (notOnPlan.includes(stage)) {
    return {
      id: stage,
      label,
      value: "Not on your plan",
      type: "status",
      tone: "warning",
      detail: "Your plan includes no more environments.",
    };
  }
  return {
    id: stage,
    label,
    value: defaultBranch(stage),
    type: "mono",
    detail: fills
      ? "A new environment, filled as Production is, with its own database, addresses and secrets."
      : "A new environment with the services of Production and its own generated secrets.",
  };
}

/** What the plan puts in each environment of the project it creates, before AntelopeJS Cloud holds any. */
const FILL_ITEM: KeyValueListItem = {
  id: "fill",
  label: "Databases and variables",
  value: "In each environment",
  detail:
    "The databases the project's modules need, the app's connection to them, and the variables AntelopeJS Cloud decides, generated secrets included.",
};

/** What the plan does with Production, as its row says. */
function productionText({
  project,
  lacks,
}: Pick<SetupFacts, "project" | "lacks">): string {
  if (project?.isNew) return "Created with the project";
  const isFilled =
    lacks.kind === "read" &&
    lacks.environments.some(
      ({ name, lacks: found }) => name === PRODUCTION && found.length > 0,
    );
  return isFilled ? "Gets what it lacks" : "Kept as it is";
}

/** What applying the plan creates or links on AntelopeJS Cloud, in order. */
export function planItems(state: SetupState): KeyValueListItem[] {
  const { facts, setup } = state;
  const { project, repository } = facts;
  if (!project) return [];
  const remote = repository.remote?.webUrl ? repository.remote : null;
  const planned = plannedOf({ facts, setup });
  const { address, dashboard, storage } = planned;
  return [
    {
      id: "project",
      label: "Project",
      value: project.slug,
      type: "mono",
      detail: project.isNew
        ? `Created in ${project.region ?? "the default region"}.`
        : "Exists on AntelopeJS Cloud.",
    },
    {
      id: "production",
      label: "Production",
      value: productionText(facts),
      detail: "Protected. Receives the versions you promote.",
    },
    ...(setup?.environments ?? []).map((stage) =>
      stageItem(stage, setup?.notOnPlan ?? [], fillsEnvironments(state)),
    ),
    ...(address === null ? [] : [addressItem(address)]),
    ...(dashboard === null ? [] : [dashboardItem(dashboard)]),
    ...(storage?.kind === "local_disk" ? [storageItem(storage.key)] : []),
    ...(project.isNew ? [FILL_ITEM] : []),
    ...lackItems(state, planned),
    ...deployItems(state),
    remote
      ? {
          id: "repository",
          label: "Repository",
          value: remote.label,
          type: "mono",
          detail:
            "Linked to the project: AntelopeJS Cloud builds each environment from its branch.",
        }
      : {
          id: "repository",
          label: "Repository",
          value: "No GitHub remote",
          type: "status",
          tone: "warning",
        },
  ];
}
