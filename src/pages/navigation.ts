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
      },
      {
        id: "changes",
        label: "Unpublished changes",
        icon: "i-ph-file-code",
      },
      {
        id: "versions",
        label: "Versions",
        icon: "i-ph-tag",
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
      },
      {
        id: "deployments",
        label: "Deployments",
        icon: "i-ph-cloud-arrow-up",
      },
    ],
  },
  {
    id: "cloud",
    label: "AntelopeJS Cloud",
    pages: [
      { id: "resources", label: "Resources", icon: "i-ph-cube" },
      { id: "variables", label: "Variables", icon: "i-ph-key" },
      { id: "logs", label: "Logs", icon: "i-ph-terminal-window" },
      { id: "connection", label: "Connection", icon: "i-ph-plugs-connected" },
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
 * Where a built page sits in the sidebar: its label, icon, group and order,
 * as the navigation table declares them.
 */
export function navigationEntry(id: BuiltPageId): MenuOptions {
  const placement = PLACEMENTS.find(({ page }) => page.id === id);
  if (!placement) throw new Error(`No navigation entry "${id}"`);
  return placement.options;
}
