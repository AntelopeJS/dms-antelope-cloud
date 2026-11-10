import { EmptyState } from "@antelopejs/interface-dms/base/empty-state";
import {
  Category,
  type MenuOptions,
  PageController,
  RegisterModule,
  RegisterPage,
} from "@antelopejs/interface-dms/page";

const MODULE_ID = "antelope-cloud";
const TRANSPARENT_SLUG = "/";
const STUB_TITLE = "Coming soon";

/** A page of the module's sidebar. Its id is also its URL slug. */
interface NavigationPage {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  /**
   * What the page will hold, shown as its empty state while the page is not
   * built. A page without it is registered by its own file.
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
        stub: "What runs where on Antelope Cloud, what is waiting to ship, and the next version to move forward.",
      },
      {
        id: "changes",
        label: "Unpublished changes",
        icon: "i-ph-file-code",
        stub: "The edits made in the DMS since the last published version, to review before you publish them as a new version.",
      },
      {
        id: "versions",
        label: "Versions",
        icon: "i-ph-tag",
        stub: "Every published version of the project and the environments each one runs on.",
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
        stub: "Each environment is a branch that Antelope Cloud builds and serves, with its own database and secrets.",
      },
      {
        id: "deployments",
        label: "Deployments",
        icon: "i-ph-cloud-arrow-up",
        stub: "Every time Antelope Cloud put a version on an environment: what triggered it and how it ended.",
      },
    ],
  },
  {
    id: "cloud",
    label: "Antelope Cloud",
    pages: [
      {
        id: "resources",
        label: "Resources",
        icon: "i-ph-cube",
        stub: "What Antelope Cloud runs for each environment, derived from the modules in antelope.config.ts.",
      },
      {
        id: "variables",
        label: "Variables",
        icon: "i-ph-key",
        stub: "The values behind the envOverrides of antelope.config.ts, for each environment.",
      },
      {
        id: "logs",
        label: "Logs",
        icon: "i-ph-terminal-window",
        stub: "What the app prints on each environment, streamed live from Antelope Cloud.",
      },
      {
        id: "connection",
        label: "Connection",
        icon: "i-ph-plugs-connected",
        stub: "How this project is linked to Antelope Cloud: the account, the workspace and project, and the repository it builds from.",
      },
    ],
  },
  {
    id: "onboarding",
    label: "Onboarding",
    pages: [
      {
        id: "setup",
        label: "First-run setup",
        icon: "i-ph-flag-banner",
        stub: "The steps that put this project online on Antelope Cloud. Nothing is created there before you apply the plan.",
      },
    ],
  },
  {
    id: "shell",
    label: "Shell",
    pages: [
      {
        id: "integrations",
        label: "Shell integrations",
        icon: "i-ph-plug",
        stub: "What Antelope Cloud adds to the rest of the DMS: a publish chip in the navbar and an environments widget for dashboards.",
      },
    ],
  },
] as const satisfies readonly NavigationGroup[];

RegisterModule({
  id: MODULE_ID,
  title: "Antelope Cloud",
  description: "Connect this project to Antelope Cloud and publish it",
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
