import type {
  EnvironmentResource,
  PlannedResource,
  ResourcePlan,
  UnprovidedResource,
} from "@antelopejs/cloud-sdk";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type { NavCardItem } from "@antelopejs/interface-dms/base/nav-card-grid";
import type { Tone } from "@antelopejs/interface-dms/base/types/tone";
import { MODULE_URL_PREFIX } from "@antelopejs/interface-dms/page";
import { MODULE_ID } from "../pages/slugs";
import { monthlyCostText, plural } from "./format";
import type { ProjectModules } from "./modules";
import { databaseNameOf, shownVersionOf } from "./product-name";
import type { ResourcesRead } from "./read";

type Environment = Extract<ResourcesRead, { kind: "ok" }>;

/**
 * A need Cloud cannot provide. `alternative` is the module and resource Cloud
 * offers in its place; older Cloud APIs and SDK versions do not send it.
 */
export type UnprovidedNeed = UnprovidedResource & {
  readonly alternative?: {
    readonly module: string;
    readonly resource: string;
  };
};

/**
 * One resource card: a database that runs on the environment, one the plan
 * creates, or a need AntelopeJS Cloud cannot provide.
 */
export type ResourceCard =
  | { state: "running"; resource: EnvironmentResource }
  | { state: "planned"; planned: PlannedResource }
  | { state: "refused"; planned: PlannedResource }
  | { state: "unprovided"; need: UnprovidedNeed };

interface CardPresentation {
  readonly label: string;
  readonly tone: Tone;
  readonly icon: string;
}

const CARD_STATES = {
  running: { label: "Running", tone: "success", icon: "i-ph-database" },
  planned: { label: "To create", tone: "warning", icon: "i-ph-plus-circle" },
  refused: {
    label: "Refused by your plan",
    tone: "error",
    icon: "i-ph-lock-simple",
  },
  unprovided: {
    label: "Not available",
    tone: "error",
    icon: "i-ph-prohibit",
  },
} as const satisfies Record<ResourceCard["state"], CardPresentation>;

/** What each reason Cloud cannot provide a need says, below the card's title. */
const UNPROVIDED_REASONS = {
  not_offered: {
    label: "Not available",
    text: "AntelopeJS Cloud does not run it yet. Point the app to a database you run elsewhere.",
  },
  not_on_plan: {
    label: "Not on your plan",
    text: "AntelopeJS Cloud runs it, but your plan does not include it.",
  },
} as const satisfies Record<
  UnprovidedResource["reason"],
  { readonly label: string; readonly text: string }
>;

/** The sentence below an unprovided card's title: Cloud's alternative when it names one. */
export function unprovidedText(need: UnprovidedNeed): string {
  if (need.reason === "not_offered" && need.alternative) {
    const { resource, module } = need.alternative;
    return `${need.resource} is not available on AntelopeJS Cloud. Use ${resource} (${module}) instead.`;
  }
  return UNPROVIDED_REASONS[need.reason].text;
}

const MODE_TEXTS = { single: "single node", ha: "high availability" } as const;

const VARIABLES_PAGE = `${MODULE_URL_PREFIX}/${MODULE_ID}/variables`;

/**
 * The cards of an environment: what runs, what the plan creates, or what it
 * would create when Cloud refuses the plan, and what Cloud cannot provide.
 */
export function resourceCards(
  resources: readonly EnvironmentResource[],
  plan: ResourcePlan,
): ResourceCard[] {
  return [
    ...resources.map((resource) => ({ state: "running" as const, resource })),
    ...plan.create.map((planned) => ({
      state: plan.canApply ? ("planned" as const) : ("refused" as const),
      planned,
    })),
    ...plan.unprovided.map((need) => ({ state: "unprovided" as const, need })),
  ];
}

function figuresOf(
  resource: EnvironmentResource | PlannedResource,
): Pick<NavCardItem, "description" | "readout"> {
  const { mode, instances, volumeGb, backups } = resource;
  const readout = [
    `${resource.connectionVariable}`,
    backups ? "Backed up off the cluster" : "No backups",
  ];
  if (resource.monthlyCost) readout.push(monthlyCostText(resource.monthlyCost));
  if (resource.module) readout.push(`Serves ${resource.module}`);
  return {
    description: [
      shownVersionOf(resource),
      MODE_TEXTS[mode],
      plural(instances, "instance"),
      `${volumeGb} GB volume`,
    ]
      .filter(Boolean)
      .join(" · "),
    readout,
  };
}

/** What a card says besides its look: its title, its state and its figures. */
interface CardFigures {
  title: string;
  state: string;
  details: Pick<NavCardItem, "description" | "readout">;
}

function cardFigures(card: ResourceCard): CardFigures {
  if (card.state === "running") {
    return {
      title: databaseNameOf(card.resource),
      state: CARD_STATES.running.label,
      details: figuresOf(card.resource),
    };
  }
  if (card.state === "planned" || card.state === "refused") {
    return {
      title: databaseNameOf(card.planned),
      state: CARD_STATES[card.state].label,
      details: figuresOf(card.planned),
    };
  }
  const reason = UNPROVIDED_REASONS[card.need.reason];
  const readout = [`Serves ${card.need.module}`];
  if (card.need.reason === "not_on_plan") {
    readout.push(`Needs the ${card.need.requiredTier} plan or above`);
  }
  return {
    title: card.need.resource,
    state: reason.label,
    details: { description: unprovidedText(card.need), readout },
  };
}

/** The `NavCardGrid` item of a card: its look from the state table, its figures from the API. */
export function cardItem(card: ResourceCard, index: number): NavCardItem {
  const { tone, icon } = CARD_STATES[card.state];
  const { title, state, details } = cardFigures(card);
  return {
    id: `${card.state}-${index}`,
    title,
    icon,
    iconTone: tone,
    to: VARIABLES_PAGE,
    state,
    stateTone: tone,
    ...details,
  };
}

/** What a module of the project becomes on Cloud, one row for each thing it needs. */
interface Placement {
  readonly text: string;
  readonly tone: Tone;
  readonly detail?: string;
}

function placementsOf(module: string, environment: Environment): Placement[] {
  const { plan } = environment;
  return [
    ...plan.existing
      .filter((existing) => existing.module === module)
      .map(({ name }) => ({
        text: `Running as ${name}`,
        tone: CARD_STATES.running.tone,
      })),
    ...plan.create
      .filter((planned) => planned.module === module)
      .map((planned) =>
        plan.canApply
          ? {
              text: `${databaseNameOf(planned)} to create as ${planned.name}`,
              tone: CARD_STATES.planned.tone,
            }
          : {
              text: `${databaseNameOf(planned)} refused by your plan`,
              tone: CARD_STATES.refused.tone,
            },
      ),
    ...plan.unprovided
      .filter((need) => need.module === module)
      .map((need) => ({
        text: `${need.resource}: ${UNPROVIDED_REASONS[need.reason].label.toLowerCase()}`,
        tone: CARD_STATES.unprovided.tone,
      })),
  ];
}

const INSIDE_APP: Placement = {
  text: "Runs inside the app service",
  tone: "neutral",
};

function derivedRows(
  module: string,
  environment: Environment,
): KeyValueListItem[] {
  const placements = placementsOf(module, environment);
  return (placements.length > 0 ? placements : [INSIDE_APP]).map(
    ({ text, tone }, index) => ({
      id: `${module}-${index}`,
      label: module,
      value: text,
      type: "status",
      tone,
    }),
  );
}

/**
 * The "How this is derived" rows: each module of the project's
 * `antelope.config.ts` and what it becomes on Cloud, then the modules that
 * run inside the app service.
 */
export function derivedItems(
  modules: ProjectModules,
  environment: Environment,
): KeyValueListItem[] {
  return [
    ...modules.packages.flatMap((module) => derivedRows(module, environment)),
    ...modules.inApp.map((module) => ({
      id: `${module}-inside`,
      label: module,
      value: INSIDE_APP.text,
      type: "status" as const,
      tone: INSIDE_APP.tone,
      detail: "A local or git module of the project",
    })),
  ];
}

function ceilingText(use: {
  used: number;
  ceiling: number;
  afterApply: number;
}) {
  const now = `${use.used} / ${use.ceiling}`;
  return use.afterApply === use.used ? now : `${now} → ${use.afterApply}`;
}

/** The environment and the ceilings of its plan, with what applying the plan would leave. */
export function limitItems(environment: Environment): KeyValueListItem[] {
  const { limits } = environment.plan;
  const { servicesPerEnvironment, databasesPerEnvironment } = limits;
  const items: KeyValueListItem[] = [
    {
      id: "environment",
      label: "Environment",
      value: environment.environment.name,
      type: "mono",
    },
    {
      id: "plan",
      label: "Plan",
      value: limits.planName ?? limits.tier,
      detail: `${limits.tier} tier`,
    },
    {
      id: "services",
      label: "Services per environment",
      value: ceilingText(servicesPerEnvironment),
      type: "mono",
      tone:
        servicesPerEnvironment.afterApply > servicesPerEnvironment.ceiling
          ? "warning"
          : undefined,
    },
  ];
  if (databasesPerEnvironment) {
    items.push({
      id: "databases",
      label: "Databases per environment",
      value: ceilingText(databasesPerEnvironment),
      type: "mono",
      tone:
        databasesPerEnvironment.afterApply > databasesPerEnvironment.ceiling
          ? "warning"
          : undefined,
    });
  }
  return items;
}
