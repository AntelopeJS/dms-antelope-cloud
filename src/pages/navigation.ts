import { EmptyState } from "@antelopejs/interface-dms/base/empty-state";
import {
  Category,
  type MenuOptions,
  PageController,
  RegisterModule,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { MODULE_ID } from "./slugs";

const TRANSPARENT_SLUG = "/";
const STUB_TITLE = "Coming soon";

/** A page of the module's sidebar. Its id is also its URL slug. */
interface NavigationPage {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  /** What the page holds, in one sentence: the DMS warns about a listed page without one. */
  readonly description: string;
  /**
   * What the page will hold, shown as its empty state while the page is not
   * built. A page without it is registered by its own file, through
   * {@link navigationEntry}.
   */
  readonly stub?: string;
}

/** A labelled group of the sidebar and its pages, in order. */
interface NavigationGroup {
  readonly id: string;
  readonly label: string;
  readonly pages: readonly NavigationPage[];
}

const NAVIGATION = [
  {
    id: "release",
    label: "Release",
    pages: [
      {
        id: "overview",
        label: "Overview",
        icon: "i-ph-squares-four",
        description:
          "What runs where on AntelopeJS Cloud, and what the project still lacks.",
      },
      {
        id: "changes",
        label: "Unpublished changes",
        icon: "i-ph-file-code",
        description:
          "The edits made since the last version, and the form that publishes them.",
      },
      {
        id: "versions",
        label: "Versions",
        icon: "i-ph-tag",
        description: "Every published version, and the environments it is on.",
      },
    ],
  },
  {
    id: "environments",
    label: "Environments",
    pages: [
      {
        id: "environments",
        label: "Environments",
        icon: "i-ph-stack",
        description:
          "The stages a version goes through, and what each one serves.",
      },
      {
        id: "deployments",
        label: "Deployments",
        icon: "i-ph-cloud-arrow-up",
        description: "Every deployment of the project, newest first.",
      },
    ],
  },
  {
    id: "cloud",
    label: "AntelopeJS Cloud",
    pages: [
      {
        id: "resources",
        label: "Resources",
        icon: "i-ph-cube",
        description:
          "The databases each environment runs, and those its next version needs.",
      },
      {
        id: "variables",
        label: "Variables",
        icon: "i-ph-key",
        description:
          "The variables and secrets each environment gives its services.",
      },
      {
        id: "logs",
        label: "Logs",
        icon: "i-ph-terminal-window",
        description: "What each service of an environment prints, live.",
      },
      {
        id: "connection",
        label: "Connection",
        icon: "i-ph-plugs-connected",
        description:
          "The AntelopeJS Cloud account and project this DMS publishes to.",
      },
    ],
  },
] as const satisfies readonly NavigationGroup[];

type NavigationEntry = (typeof NAVIGATION)[number]["pages"][number];

/** A page of the sidebar that its own file registers instead of a stub. */
export type BuiltPageId = Exclude<NavigationEntry, { stub: string }>["id"];

RegisterModule({
  id: MODULE_ID,
  title: "AntelopeJS Cloud",
  description: "Connect this project to AntelopeJS Cloud and publish it",
  icon: "i-ph-rocket-launch",
  landingPage: "overview",
});

const GROUPS: readonly NavigationGroup[] = NAVIGATION;

const PLACEMENTS = GROUPS.flatMap((group, groupOrder) => {
  const category = Category(group.id, {
    displayName: group.label,
    module: MODULE_ID,
    urlSlug: TRANSPARENT_SLUG,
    type: "label",
    order: groupOrder,
  });
  return group.pages.map((page, order) => ({
    page,
    options: {
      displayName: page.label,
      icon: page.icon,
      description: page.description,
      module: MODULE_ID,
      category,
      urlSlug: page.id,
      order,
    } satisfies MenuOptions,
  }));
});

for (const { page, options } of PLACEMENTS) {
  if (page.stub !== undefined) {
    RegisterPage()(
      class extends PageController(page.id, options) {
        static emptyState = EmptyState({
          title: STUB_TITLE,
          description: page.stub,
          icon: page.icon,
        });
      },
    );
  }
}

/**
 * Where a built page sits in the sidebar: its label, icon, description, group
 * and order, as the navigation table declares them.
 */
export function navigationEntry(id: BuiltPageId): MenuOptions {
  const placement = PLACEMENTS.find(({ page }) => page.id === id);
  if (!placement) throw new Error(`No navigation entry "${id}"`);
  return placement.options;
}
