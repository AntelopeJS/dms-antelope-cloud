import type {
  BannerButtonAction,
  BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import type { NavCardItem } from "@antelopejs/interface-dms/base/nav-card-grid";
import type { Connection, Unfed } from "./connect";
import { dependencies } from "./format";
import { databaseNameOf } from "./product-name";
import type { ResourcesRead } from "./read";
import { environmentRoute, RESOURCES_ROUTES, resourcesPageUrl } from "./routes";

function reviewPlan(environment: string): BannerButtonAction {
  return {
    label: "Review plan",
    icon: "i-ph-cube",
    target: {
      type: "api",
      url: environmentRoute(RESOURCES_ROUTES.apply, environment),
      method: "POST",
      successMessage: "Resources created",
    },
    confirm: {
      from: environmentRoute(RESOURCES_ROUTES.planDialog, environment),
    },
  };
}

/** What the page says of an environment the project does not list. */
export function unknownEnvironmentTexts(requested: string) {
  return {
    title: `No environment named ${requested}`,
    description:
      "The project lists no such environment. Choose one of its environments below.",
  };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function connectBanner(
  environment: string,
  missing: readonly Connection[],
): BannerContent {
  const databases = unique(
    missing.map(({ database }) => databaseNameOf(database)),
  );
  const variables = unique(missing.map(({ variable }) => variable));
  const one = variables.length === 1;
  return {
    tone: "info",
    icon: "i-ph-plugs",
    title: `${databases.join(", ")} on ${environment} ${databases.length === 1 ? "isn't" : "aren't"} connected to the app`,
    description: `The app does not receive ${variables.join(", ")} yet. Connect, and AntelopeJS Cloud sets ${one ? "it" : "them"} from what the database publishes and keeps ${one ? "it" : "them"} current; the next deployment reads ${one ? "it" : "them"}.`,
    actions: [
      {
        label: "Connect",
        icon: "i-ph-plugs-connected",
        target: {
          type: "api",
          url: environmentRoute(RESOURCES_ROUTES.apply, environment),
          method: "POST",
          successMessage: "Database connected",
        },
      },
    ],
  };
}

function unfedBanner([first]: readonly [Unfed, ...Unfed[]]): BannerContent {
  return {
    tone: "warning",
    icon: "i-ph-plugs",
    title: `Nothing carries the address of ${databaseNameOf(first.database)} into the app`,
    description: `antelope.config.ts has no envOverrides entry that feeds ${first.path}. Add one, such as ${first.suggestion}: "${first.path}", and AntelopeJS Cloud sets it from the database.`,
  };
}

/**
 * The call to action at the top of the page: how many dependencies of the
 * environment are not running yet, and the plan to review. On a plan Cloud
 * refuses, it warns that they cannot be created. Once they all run, it says
 * which database the app is not connected to, with the action that connects
 * it, or the `envOverrides` line whose absence leaves a database unreachable.
 * `null` when the plan creates nothing and every database is connected.
 */
export function resourcesBanner(read: ResourcesRead): BannerContent | null {
  if (read.kind === "unknown_environment") {
    return {
      tone: "warning",
      icon: "i-ph-magnifying-glass",
      ...unknownEnvironmentTexts(read.requested),
    };
  }
  if (read.kind !== "ok") return null;
  const { name } = read.environment;
  const { length } = read.plan.create;
  if (length === 0) {
    const { missing, unfed } = read.connections;
    if (missing.length > 0) return connectBanner(name, missing);
    const [first, ...others] = unfed;
    return first ? unfedBanner([first, ...others]) : null;
  }
  const count = dependencies(length);
  if (!read.plan.canApply) {
    return {
      tone: "warning",
      icon: "i-ph-cube",
      title: `${count} on ${name} can't be created on your plan`,
      description:
        "AntelopeJS Cloud refuses this plan, so publishing does not create them. Review the plan to see why.",
      actions: [reviewPlan(name)],
    };
  }
  return {
    tone: "info",
    icon: "i-ph-cube",
    title: `${count} on ${name} ${length === 1 ? "isn't" : "aren't"} running yet`,
    description:
      "Publishing does not create them: AntelopeJS Cloud creates them when you apply the plan. Review it and apply it before you publish.",
    actions: [reviewPlan(name)],
  };
}

/**
 * What the next version needs on an environment that it does not run, for
 * the publish form: the databases the plan creates, named after the modules
 * that need them, with a link to review the plan. Publishing never creates
 * them: AntelopeJS Cloud does when the plan is applied, unless it refuses the
 * plan. `null` when the version needs nothing more.
 */
export function publishNote(read: ResourcesRead): BannerContent | null {
  if (read.kind !== "ok" || read.plan.create.length === 0) return null;
  const { create, canApply } = read.plan;
  const { name } = read.environment;
  const labels = create.map(databaseNameOf).join(", ");
  const modules = create.map(({ module }) => module).join(", ");
  const detected = `Detected from ${modules} in antelope.config.ts.`;
  const one = create.length === 1;
  const what = one
    ? `a dependency${canApply ? "" : " your plan refuses"}: ${labels}`
    : `${create.length} dependencies${canApply ? "" : " your plan refuses"}: ${labels}`;
  return {
    tone: "warning",
    size: "sm",
    icon: "i-ph-cube",
    title: `This version needs ${what}`,
    description: canApply
      ? `${detected} ${one ? "It isn't" : "They aren't"} running on ${name}, and publishing does not create ${one ? "it" : "them"}: review the plan and apply it first.`
      : `${detected} The plan of ${name} refuses ${one ? "it" : "them"}, so publishing does not create ${one ? "it" : "them"}.`,
    actions: [
      {
        label: "Review plan",
        icon: "i-ph-arrow-right",
        to: resourcesPageUrl(name),
      },
    ],
  };
}

/** The environments of the project, each a link to the page for it. */
export function environmentItems(read: ResourcesRead): NavCardItem[] {
  if (read.kind !== "ok" && read.kind !== "unknown_environment") return [];
  return read.environments.map(({ id, name }) => ({
    id,
    title: name,
    icon: "i-ph-stack",
    to: resourcesPageUrl(name),
    description: `See what AntelopeJS Cloud runs on ${name}.`,
  }));
}
