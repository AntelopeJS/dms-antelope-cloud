import type {
  BannerButtonAction,
  BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import type { NavCardItem } from "@antelopejs/interface-dms/base/nav-card-grid";
import { dependencies } from "./format";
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

/**
 * The call to action at the top of the page: how many dependencies of the
 * environment are not running yet, and the plan to review. `null` when the
 * plan creates nothing.
 */
export function resourcesBanner(read: ResourcesRead): BannerContent | null {
  if (read.kind !== "ok" || read.plan.create.length === 0) return null;
  const { name } = read.environment;
  const { length } = read.plan.create;
  return {
    tone: "info",
    icon: "i-ph-cube",
    title: `${dependencies(length)} on ${name} ${length === 1 ? "isn't" : "aren't"} running yet`,
    description:
      "Antelope Cloud creates them when the next version reaches this environment. Review the plan to have them ready before you publish.",
    actions: [reviewPlan(name)],
  };
}

/**
 * What the next version adds to an environment, for the publish form: the
 * databases the plan creates, named after the modules that need them, with a
 * link to review the plan. `null` when it adds nothing.
 */
export function publishNote(read: ResourcesRead): BannerContent | null {
  if (read.kind !== "ok" || read.plan.create.length === 0) return null;
  const { create } = read.plan;
  const { name } = read.environment;
  const labels = create.map(({ label }) => label).join(", ");
  const modules = create.map(({ module }) => module).join(", ");
  return {
    tone: "info",
    size: "sm",
    icon: "i-ph-cube",
    title:
      create.length === 1
        ? `This version adds a dependency: ${labels}`
        : `This version adds ${create.length} dependencies: ${labels}`,
    description: `Detected from ${modules} in antelope.config.ts. Created on ${name} before the build.`,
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
  if (read.kind !== "ok") return [];
  return read.environments.map(({ id, name }) => ({
    id,
    title: name,
    icon: "i-ph-stack",
    to: resourcesPageUrl(name),
    description: `See what Antelope Cloud runs on ${name}.`,
  }));
}
