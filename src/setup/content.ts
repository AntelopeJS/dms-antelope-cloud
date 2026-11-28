import type { CloudApi } from "@antelopejs/cloud-sdk";
import type {
  BannerButtonAction,
  BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { Form } from "@antelopejs/interface-dms/base/form";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import { HttpMethod } from "@antelopejs/interface-dms/base/types/http";
import type { Tone } from "@antelopejs/interface-dms/base/types/tone";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import type { CloudRead } from "../connection/cloud";
import { connectionBanner } from "../connection/content";
import {
  DASHBOARD_DOCKERFILE,
  type DashboardBuild,
} from "../dashboard/dockerfile";
import type { AppAddress } from "../environments/address";
import { defaultBranch, environmentLabel } from "../environments/pipeline";
import { modulePageSlug, SETUP_PAGE_SLUG } from "../pages/slugs";
import type { ApplyItem } from "./apply";
import {
  currentStep,
  type SetupState,
  type SetupStep,
  type StepStatus,
} from "./steps";
import { servicesPlanOf } from "./rollout";
import { type AppStorage, storageItem, storageNote } from "./storage";
import { EXTRA_STAGES, type ExtraStage, type StoredSetup } from "./store";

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
    type: "modal",
    size: "sm",
    title: "Apply the plan?",
    component: Form({
      description:
        "AntelopeJS Cloud creates what the plan lists. Running it again creates only what is missing.",
      kind: "action",
      submitUrl: setupRoute(SETUP_ROUTES.apply),
      submitUrlMethod: HttpMethod.post,
      submitLabel: "Apply plan",
      successMessage: "Plan applied",
      redirectOnSuccess: modulePageSlug("overview"),
    }).serializeSync(),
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

const PLAN_STEP: BannerContent = {
  tone: "primary",
  icon: "i-ph-list-checks",
  title: "Review the plan, then apply it",
  description:
    "Production comes with the project. Add the stages a version goes through before it, then apply.",
  actions: [
    {
      label: "Choose environments",
      icon: "i-ph-stack",
      color: "neutral",
      target: post(SETUP_ROUTES.planStages, "Environments planned"),
      confirm: { from: setupRoute(SETUP_ROUTES.stagesDialog) },
    },
    APPLY,
  ],
};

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

function notOnPlanText(stages: readonly string[]): string {
  return `${stages.map(environmentLabel).join(" and ")} ${stages.length === 1 ? "is" : "are"} not on your plan: it includes no more environments. Production receives publishes directly.`;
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
  /** Why the app has no address, `undefined` when it has one or the plan gives none. */
  readonly unopened?: Unopened;
  /** The port the dashboard's Dockerfile exposes, which AntelopeJS Cloud runs no service on. */
  readonly dashboardPort?: number;
  /**
   * The variable that points the app's files at a folder of the volume the
   * app still needs, `null` when none does; `undefined` when it needs none.
   */
  readonly storageKey?: string | null;
}

/**
 * What an applied plan left out, in sentences: the stages the plan has no
 * room for, why the app has no address, and why the dashboard was not
 * created. `undefined` when it left nothing out.
 */
function leftOut(
  notOnPlan: readonly string[],
  { unopened, dashboardPort, storageKey }: Unreached,
): string | undefined {
  const notes = [
    ...(notOnPlan.length === 0 ? [] : [notOnPlanText(notOnPlan)]),
    ...(unopened === undefined ? [] : [UNOPENED[unopened].note]),
    ...(dashboardPort === undefined ? [] : [dashboardNote(dashboardPort)]),
    ...(storageKey === undefined ? [] : [storageNote(storageKey)]),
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

function unreachedOf({ address, dashboard, storage }: Planned): Unreached {
  return {
    unopened:
      address === null || address.kind === "public" ? undefined : address.kind,
    dashboardPort:
      dashboard?.kind === "port_out_of_range" ? dashboard.port : undefined,
    storageKey: storage?.kind === "local_disk" ? storage.key : undefined,
  };
}

function readyText({ address, dashboard }: Planned): string {
  if (dashboard?.kind === "public") {
    return "Its environments exist and build from the repository, the app and the dashboard each on their own address. Promote a version from the Environments page.";
  }
  return address === null
    ? "Its environments exist and build from the repository. Promote a version from the Environments page."
    : "Its environments exist and build from the repository, each on its own address. Promote a version from the Environments page.";
}

function doneStep(
  slug: string,
  notOnPlan: readonly ExtraStage[],
  planned: Planned,
): BannerContent {
  return {
    tone: "success",
    icon: "i-ph-check-circle",
    title: `${slug} is ready on AntelopeJS Cloud`,
    description: leftOut(notOnPlan, unreachedOf(planned)) ?? readyText(planned),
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
  const notOnPlan = checklist.flatMap((item) =>
    item.step === "environment" && item.outcome === "not_on_plan"
      ? [item.name]
      : [],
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
  const [storageKey] = checklist.flatMap((item) =>
    item.step === "storage" ? [item.key] : [],
  );
  const warning = leftOut(notOnPlan, { unopened, dashboardPort, storageKey });
  return warning === undefined ? { checklist } : { checklist, warning };
}

/**
 * The address and the dashboard a plan gives the project it creates: both
 * `null` for a project it links, which keeps the services it has.
 */
function plannedOf({
  facts,
  setup,
}: Pick<SetupState, "facts" | "setup">): Planned {
  const managed =
    facts.connection.state === "connected" && facts.connection.managed;
  return servicesPlanOf(setup?.project, managed) === "give"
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
  if (step === "connect") return connectionBanner(facts.connection, undefined);
  if (step === "project") return PROJECT_STEP;
  if (step === "plan") {
    return setup?.repositoryNotVisible
      ? repositoryNotVisibleStep(
          facts.repository.remote?.label ?? "this repository",
        )
      : PLAN_STEP;
  }
  if (step === "done" && facts.project) {
    return doneStep(
      facts.project.slug,
      setup?.notOnPlan ?? [],
      plannedOf({ facts, setup }),
    );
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
    detail: "A new environment with the services of Production.",
  };
}

/** What applying the plan creates or links on AntelopeJS Cloud, in order. */
export function planItems({ facts, setup }: SetupState): KeyValueListItem[] {
  const { project, repository } = facts;
  if (!project) return [];
  const remote = repository.remote?.webUrl ? repository.remote : null;
  const { address, dashboard, storage } = plannedOf({ facts, setup });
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
      value: project.isNew ? "Created with the project" : "Kept as it is",
      detail: "Protected. Receives the versions you promote.",
    },
    ...(setup?.environments ?? []).map((stage) =>
      stageItem(stage, setup?.notOnPlan ?? []),
    ),
    ...(address === null ? [] : [addressItem(address)]),
    ...(dashboard === null ? [] : [dashboardItem(dashboard)]),
    ...(storage?.kind === "local_disk" ? [storageItem(storage.key)] : []),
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

/** What AntelopeJS Cloud lets a new project be, as it answers it. */
export type Onboarding = Awaited<ReturnType<CloudApi["onboardingState"]>>;

const UNAVAILABLE = {
  revoked: {
    title: "Your AntelopeJS Cloud sign-in was revoked",
    description: "Sign in again on the Connection page.",
  },
  missing: {
    title: "AntelopeJS Cloud did not say where projects go",
    description: "Try again in a moment.",
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not reach where projects go.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
  },
} as const;

/** The dialog that plans a new project: its name, from the folder's, and its region. */
export function newProjectDialog(
  onboarding: CloudRead<Onboarding> | undefined,
  suggestedSlug: string,
): ConfirmDialogSerialized {
  if (onboarding === undefined) {
    return serializeConfirmDialog({
      title: "Not connected to AntelopeJS Cloud",
      description: "Connect this DMS before you plan a project.",
      blocked: true,
    });
  }
  if (onboarding.kind !== "ok") {
    return serializeConfirmDialog({
      ...UNAVAILABLE[onboarding.kind],
      blocked: true,
    });
  }
  const { canCreateProjects, regions, defaultRegion } = onboarding.value;
  if (!canCreateProjects) {
    return serializeConfirmDialog({
      title: "This workspace can't create a project",
      description: "Link a project it has instead.",
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: "Create a project",
    description:
      "Nothing is created on AntelopeJS Cloud before you apply the plan.",
    icon: "i-ph-plus",
    confirmLabel: "Plan this project",
    fields: [
      {
        id: "slug",
        label: "Project name",
        required: true,
        hint: "From the folder name. Its addresses start with it.",
        type: new DefaultDataTypes.StringType(),
        defaultValue: suggestedSlug,
      },
      {
        id: "region",
        label: "Region",
        required: true,
        hint: "Can't be changed later.",
        type: new DefaultDataTypes.SelectType({
          items: regions.map((region) => ({ label: region, value: region })),
        }),
        defaultValue: defaultRegion,
      },
    ],
  });
}

const STAGE_TEXTS = {
  preview: "Receives your publishes first, to try a version.",
  staging: "Checks a version before it reaches Production.",
} as const satisfies Record<ExtraStage, string>;

/** The dialog that plans the stages beside Production. */
export function stagesDialog(
  setup: StoredSetup | undefined,
): ConfirmDialogSerialized {
  if (!setup) {
    return serializeConfirmDialog({
      title: "Choose the project first",
      description: "The environments are planned for a project.",
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: "Environments",
    description:
      "Production comes with the project. Each stage you add promotes to the next one.",
    icon: "i-ph-stack",
    confirmLabel: "Save environments",
    fields: EXTRA_STAGES.map((stage) => ({
      id: stage,
      type: new DefaultDataTypes.BooleanType({
        display: "card",
        icon: "i-ph-git-branch",
        label: `${environmentLabel(stage)} · ${defaultBranch(stage)}`,
        description: STAGE_TEXTS[stage],
      }),
      defaultValue: setup.environments.includes(stage),
    })),
  });
}
