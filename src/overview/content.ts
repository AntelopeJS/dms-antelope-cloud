import type { BannerContent } from "@antelopejs/interface-dms/base/banner";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type { StatGroupItem } from "@antelopejs/interface-dms/base/stat-group";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import type { CloudRead } from "../connection/cloud";
import { type CloudProject, workspaceItems } from "../connection/content";
import { missingProjectText } from "../connection/missing";
import { revokedNotice } from "../connection/revoked";
import type { ConnectionView } from "../connection/view";
import {
  deployedSince,
  deploymentName,
  environmentState,
  type EnvironmentsRead,
  failureLine,
  stageOrder,
} from "../environments/content";
import { environmentLabel, pipelineOf } from "../environments/pipeline";
import { modulePageSlug, SETUP_PAGE_SLUG } from "../pages/slugs";

/** The routes of the Overview page, relative to it. */
export const OVERVIEW_ROUTES = {
  state: "/state",
  ready: "/ready",
  banner: "/banner",
  summary: "/summary",
  pipeline: "/pipeline",
  hint: "/hint",
  remote: "/remote",
  repository: "/repository",
} as const;

/** A route of the Overview page. */
export type OverviewRoute =
  (typeof OVERVIEW_ROUTES)[keyof typeof OVERVIEW_ROUTES];

/** The URL of an Overview page route, as a block names it. */
export function overviewRoute(route: OverviewRoute): string {
  return pageRoutePath(modulePageSlug("overview"), route);
}

const OPEN_CONNECTION = {
  label: "Open Connection",
  to: modulePageSlug("connection"),
};

const UNAVAILABLE = {
  missing: {
    title: "AntelopeJS Cloud has no such project any more",
    get description() {
      return missingProjectText("Choose the project this DMS publishes again.");
    },
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not cover what runs where in this project.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "What runs where shows again once it answers.",
  },
} as const;

const PUT_ONLINE: BannerContent = {
  tone: "primary",
  icon: "i-ph-cloud",
  title: "Put this project online with AntelopeJS Cloud",
  description:
    "Choose or create the project this DMS publishes, link its repository and its environments. Nothing is created on AntelopeJS Cloud before you apply the plan.",
  actions: [{ label: "Open first-run setup", to: SETUP_PAGE_SLUG }],
};

const APPLY_MANAGED_PLAN: BannerContent = {
  tone: "primary",
  icon: "i-ph-cloud",
  title: "Put this project online with AntelopeJS Cloud",
  description:
    "AntelopeJS Cloud connected this development environment to its project. Review the plan and apply it to give Production its services and create the environments you choose.",
  actions: [{ label: "Open first-run setup", to: SETUP_PAGE_SLUG }],
};

/**
 * The call to action at the top of the Overview: why AntelopeJS Cloud cannot
 * be read, with a link to the Connection page unless it refuses the token of
 * a development environment, or to put the project online, which a managed
 * connection does until its plan is `applied`. `null` when there is none.
 */
export function overviewBanner(
  view: ConnectionView,
  access: CloudRead<unknown>["kind"],
  applied: boolean,
): BannerContent | null {
  if (view.state !== "connected") return null;
  if (access === "revoked") {
    return {
      tone: "warning",
      ...revokedNotice(view, {
        description: "Sign in again to see what runs where.",
        actions: [OPEN_CONNECTION],
      }),
    };
  }
  if (access !== "ok") {
    return {
      tone: "warning",
      ...UNAVAILABLE[access],
      actions: [OPEN_CONNECTION],
    };
  }
  if (view.managed) return applied ? null : APPLY_MANAGED_PLAN;
  return view.projectId === null ? PUT_ONLINE : null;
}

function repositoryItem(
  repository: CloudRead<string | null> | undefined,
): KeyValueListItem[] {
  if (repository === undefined) return [];
  if (repository.kind !== "ok") {
    return [
      {
        id: "repository",
        label: "Repository",
        value: "Unavailable",
        type: "status",
        tone: "warning",
      },
    ];
  }
  if (repository.value === null) {
    return [
      {
        id: "repository",
        label: "Repository",
        value: "Not linked",
        type: "status",
        tone: "warning",
        detail: "AntelopeJS Cloud builds each environment from it.",
      },
    ];
  }
  return [
    {
      id: "repository",
      label: "Repository",
      value: repository.value,
      type: "mono",
      to: `https://github.com/${repository.value}`,
    },
  ];
}

/**
 * Where this DMS publishes: the workspace, the project and its region, and
 * the GitHub repository the project builds from.
 */
export function summaryItems(
  view: ConnectionView,
  project: CloudRead<CloudProject> | undefined,
  repository: CloudRead<string | null> | undefined,
): KeyValueListItem[] {
  return [...workspaceItems(view, project), ...repositoryItem(repository)];
}

/** Each stage of the release pipeline: what it serves, its state, a failed build. */
export function pipelineItems(environments: EnvironmentsRead): StatGroupItem[] {
  if (environments?.kind !== "ok") return [];
  return pipelineOf(environments.value).stages.map((environment, index) => {
    const { serving } = environment;
    const state = environmentState(environment);
    const failure = failureLine(environment);
    const item: StatGroupItem = {
      id: environment.id,
      icon: "i-ph-stack",
      tone: state.tone,
      eyebrow: `${stageOrder(index)} · ${environmentLabel(environment.name)}`,
      value: serving ? deploymentName(serving) : "Nothing yet",
      detail: serving ? deployedSince(serving) : state.label,
      to: modulePageSlug("environments"),
    };
    if (failure) {
      item.detail = failure.text;
      item.detailTone = "error";
    }
    return item;
  });
}

/**
 * The hint of a project with one environment: versions reach it directly.
 * `null` for any other project.
 */
export function oneEnvironmentHint(
  environments: EnvironmentsRead,
): BannerContent | null {
  if (environments?.kind !== "ok") return null;
  const { stages, others } = pipelineOf(environments.value);
  const durable = [...stages, ...others];
  if (durable.length !== 1) return null;
  return {
    tone: "info",
    icon: "i-ph-stack-plus",
    title: "Test before going live",
    description: `${environmentLabel(durable[0].name)} receives publishes directly. Add a Staging environment to check a version before it goes live.`,
    actions: [
      { label: "Manage environments", to: modulePageSlug("environments") },
    ],
  };
}
