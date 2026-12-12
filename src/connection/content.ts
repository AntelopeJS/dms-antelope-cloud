import { webUrl } from "../web-url";
import type { CloudApi } from "@antelopejs/cloud-sdk";
import type {
  BannerButtonAction,
  BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import type { GuardFallback } from "@antelopejs/interface-dms/base/guard";
import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { modulePageSlug, SETUP_PAGE_SLUG } from "../pages/slugs";
import type { CloudRead } from "./cloud";
import type { Repository } from "./repository";
import { revokedNotice, revokedSummary } from "./revoked";
import type { ConnectionView } from "./view";

/** The routes of the Connection page, relative to it. */
export const CONNECTION_ROUTES = {
  banner: "/banner",
  state: "/state",
  account: "/account",
  workspace: "/workspace",
  repository: "/repository",
  disconnectBanner: "/disconnect-banner",
  signOutBanner: "/sign-out-banner",
  projectDialog: "/project-dialog",
  connect: "/connect",
  cancel: "/cancel",
  project: "/project",
  disconnect: "/disconnect",
  signOut: "/sign-out",
  apiStatus: "/api-status",
} as const;

/** A route of the Connection page. */
export type ConnectionRoute =
  (typeof CONNECTION_ROUTES)[keyof typeof CONNECTION_ROUTES];

/** A project of the workspace, as the Cloud API reads it. */
export type CloudProject = Awaited<ReturnType<CloudApi["readProject"]>>;

/** The projects of the workspace, as the Cloud API lists them. */
export type CloudProjects = Awaited<ReturnType<CloudApi["listProjects"]>>;

/** What the Connection page's `Guard` reads: whether the workspace is signed in. */
export interface GuardAnswer {
  connected: boolean;
  /** Laid over the not-connected empty state: the code to confirm. */
  emptyState?: GuardFallback;
}

const MS_PER_MINUTE = 60_000;

/** The URL of a Connection page route, as a block or a button names it. */
export function connectionRoute(route: ConnectionRoute): string {
  return pageRoutePath(modulePageSlug("connection"), route);
}

function post(
  route: ConnectionRoute,
  successMessage: string,
): BannerButtonAction["target"] {
  return {
    type: "api",
    url: connectionRoute(route),
    method: "POST",
    successMessage,
  };
}

const CONNECT: BannerButtonAction = {
  label: "Connect",
  icon: "i-ph-plugs-connected",
  target: post(CONNECTION_ROUTES.connect, "Confirm the code to finish"),
};

const FAILURES = {
  denied: {
    title: "The sign-in was refused",
    description:
      "The code was declined in AntelopeJS Cloud. Connect again to get a new one.",
  },
  expired: {
    title: "The code expired before it was approved",
    description: "Connect again to get a new code.",
  },
} as const;

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

const MANAGED_ACCESS_BANNERS = {
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description:
      "The token of a development environment reaches its own project only.",
  },
  missing: {
    title: "AntelopeJS Cloud has no such project any more",
    description:
      "The project this development environment was made for is gone.",
  },
} as const;

/**
 * The banner of a connection AntelopeJS Cloud manages whose token reaches
 * less than the module asks: one only when the cloud forbids the request or
 * no longer has the project.
 */
function managedBanner(
  access: CloudRead<unknown>["kind"] | undefined,
): BannerContent | null {
  if (access !== "forbidden" && access !== "missing") return null;
  return { tone: "warning", ...MANAGED_ACCESS_BANNERS[access] };
}

/**
 * The banner of a credential AntelopeJS Cloud refuses: a person signs in
 * again from it, and the token of a development environment has no sign-in.
 */
function revokedBanner(
  view: Extract<ConnectionView, { state: "connected" }>,
): BannerContent {
  return {
    tone: "warning",
    ...revokedNotice(view, {
      description:
        "Publishing still pushes to GitHub, but can't show build status or manage environments.",
      actions: [{ ...CONNECT, label: "Sign in again" }],
    }),
  };
}

/** The call to action at the top of the page, `null` when there is none. */
export function connectionBanner(
  view: ConnectionView,
  access: CloudRead<unknown>["kind"] | undefined,
): BannerContent | null {
  if (view.state === "connected" && access === "revoked") {
    return revokedBanner(view);
  }
  if (view.state === "connected" && view.managed) {
    return managedBanner(access);
  }
  if (view.state === "disconnected") {
    return {
      tone: "primary",
      title: "Not connected to AntelopeJS Cloud",
      description:
        "Sign in with your AntelopeJS Cloud account to link this DMS to a workspace and a project.",
      actions: [CONNECT],
    };
  }
  if (view.state === "pending") {
    const minutes = Math.round(
      (view.expiresAt.getTime() - view.startedAt.getTime()) / MS_PER_MINUTE,
    );
    return {
      tone: "info",
      title: "Waiting for approval",
      description: `Confirm the code below within ${plural(minutes, "minute")}.`,
      actions: [
        {
          label: "Cancel",
          color: "neutral",
          target: post(CONNECTION_ROUTES.cancel, "Sign-in cancelled"),
        },
      ],
    };
  }
  if (view.state === "failed") {
    return {
      tone: "warning",
      ...FAILURES[view.reason],
      actions: [{ ...CONNECT, label: "Connect again" }],
    };
  }
  if (view.projectId !== null) return null;
  return {
    tone: "info",
    title: "Choose the project this DMS publishes",
    description: `Signed in to the workspace ${view.workspace.name ?? view.workspace.id}.`,
    actions: [
      {
        label: "Choose project",
        icon: "i-ph-folder-simple",
        target: post(CONNECTION_ROUTES.project, "Project chosen"),
        confirm: { from: connectionRoute(CONNECTION_ROUTES.projectDialog) },
      },
      { label: "Open first-run setup", to: SETUP_PAGE_SLUG },
    ],
  };
}

/** Whether the page shows the connection's sections, and the code while one is pending. */
export function guardAnswer(view: ConnectionView): GuardAnswer {
  if (view.state !== "pending") {
    return { connected: view.state === "connected" };
  }
  const link = URL.parse(view.verificationUri);
  const shown = link ? `${link.host}${link.pathname}` : view.verificationUri;
  const confirmAt = webUrl(view.verificationUriComplete);
  return {
    connected: false,
    emptyState: {
      title: "Your code",
      description:
        "Open the link and confirm this code, signed in to your AntelopeJS Cloud workspace.",
      icon: "i-ph-device-mobile",
      code: { content: view.userCode },
      actions: confirmAt
        ? [
            {
              label: `Open ${shown}`,
              icon: "i-ph-arrow-square-out",
              to: confirmAt,
            },
          ]
        : [],
    },
  };
}

const DELETED_USER = "A deleted user";
const MANAGED_BY_CLOUD = "Managed by AntelopeJS Cloud";

const MANAGED_ACCOUNT_ITEMS: KeyValueListItem[] = [
  {
    id: "account",
    label: "Account",
    value: MANAGED_BY_CLOUD,
    detail:
      "This DMS runs in an AntelopeJS Cloud development environment: nobody signs it in.",
  },
  {
    id: "credentials",
    label: "Credentials",
    value: MANAGED_BY_CLOUD,
    type: "status",
    tone: "success",
    detail:
      "A token limited to this project, given by the environment. It is never stored and never sent to the browser.",
  },
];

/** Who signed the workspace in, and how its token is kept. */
export function accountItems(view: ConnectionView): KeyValueListItem[] {
  if (view.state !== "connected") return [];
  if (view.managed) return MANAGED_ACCOUNT_ITEMS;
  return [
    {
      id: "connectedBy",
      label: "Connected by",
      value: view.connectedBy ?? DELETED_USER,
    },
    {
      id: "connectedAt",
      label: "Connected",
      value: view.connectedAt.toISOString(),
      type: "date",
    },
    {
      id: "credentials",
      label: "Credentials",
      value: "Encrypted on this server",
      type: "status",
      tone: "success",
      detail:
        "A workspace token issued by the device flow. Revoke it from your AntelopeJS Cloud profile.",
    },
  ];
}

const PROJECT_UNAVAILABLE = {
  missing: "AntelopeJS Cloud has no such project any more",
  forbidden: "AntelopeJS Cloud does not allow this token here",
  unreachable: "AntelopeJS Cloud did not answer",
} as const;

function projectItems(
  view: Extract<ConnectionView, { state: "connected" }>,
  project: CloudRead<CloudProject> | undefined,
): KeyValueListItem[] {
  if (view.projectId === null || project === undefined) {
    return [
      {
        id: "project",
        label: "Project",
        value: "Not chosen",
        type: "status",
        tone: "warning",
      },
    ];
  }
  if (project.kind !== "ok") {
    return [
      {
        id: "project",
        label: "Project",
        value: "Unavailable",
        type: "status",
        tone: "warning",
        detail:
          project.kind === "revoked"
            ? revokedSummary(project)
            : PROJECT_UNAVAILABLE[project.kind],
      },
    ];
  }
  const { slug, region, environments } = project.value;
  const services = environments.reduce(
    (count, environment) => count + environment.services.length,
    0,
  );
  return [
    {
      id: "project",
      label: "Project",
      value: slug,
      type: "mono",
      detail: `${plural(environments.length, "environment")} · ${plural(services, "service")}`,
    },
    {
      id: "region",
      label: "Region",
      value: region,
      type: "mono",
      detail: "Set when the project was created. Data and services stay there.",
    },
  ];
}

/** The workspace signed in and the project this DMS publishes. */
export function workspaceItems(
  view: ConnectionView,
  project: CloudRead<CloudProject> | undefined,
): KeyValueListItem[] {
  if (view.state !== "connected") return [];
  if (view.managed) return projectItems(view, project);
  const { id, name } = view.workspace;
  const workspace: KeyValueListItem = {
    id: "workspace",
    label: "Workspace",
    value: name ?? id,
  };
  if (name !== null) workspace.detail = id;
  return [workspace, ...projectItems(view, project)];
}

/** The repository the module publishes: its origin remote and branch. */
export function repositoryItems(repository: Repository): KeyValueListItem[] {
  const { remote, branch } = repository;
  const remoteItem: KeyValueListItem = remote
    ? {
        id: "remote",
        label: "Remote",
        value: remote.label,
        type: "mono",
        detail: "Read from git config remote.origin.url.",
      }
    : {
        id: "remote",
        label: "Remote",
        value: "No origin remote",
        type: "status",
        tone: "warning",
        detail: "AntelopeJS Cloud builds from a GitHub repository.",
      };
  if (remote?.webUrl) remoteItem.to = remote.webUrl;
  return [
    remoteItem,
    {
      id: "branch",
      label: "Working branch",
      value: branch ?? "Detached HEAD",
      type: "mono",
    },
  ];
}

/** What a page's repository `Guard` reads: whether origin is on GitHub, and how to put it there. */
export interface RemoteAnswer {
  remote: boolean;
  /** Laid over the guard's fallback: the commands that add the remote. */
  emptyState?: GuardFallback;
}

const DEFAULT_BRANCH = "main";

/**
 * Whether AntelopeJS Cloud can build the repository the module publishes: its
 * origin is on GitHub. When it is not, the git commands that make it so.
 */
export function remoteAnswer(repository: Repository): RemoteAnswer {
  if (repository.remote?.webUrl) return { remote: true };
  const add = repository.remote ? "remote set-url" : "remote add";
  const branch = repository.branch ?? DEFAULT_BRANCH;
  return {
    remote: false,
    emptyState: {
      code: {
        language: "shell",
        content: `git ${add} origin git@github.com:<owner>/<name>.git\ngit push -u origin ${branch}`,
      },
    },
  };
}

/** Why a page's repository `Guard` shows nothing: origin is not on GitHub. */
export const NO_GITHUB_REMOTE: GuardFallback = {
  title: "This project has no GitHub remote",
  description:
    "AntelopeJS Cloud builds from GitHub: each environment follows a branch. Create a repository, then add it as origin.",
  icon: "i-ph-github-logo",
};

/** The Disconnect row of the danger zone, while a project is chosen. */
export function disconnectBanner(view: ConnectionView): BannerContent | null {
  if (view.state !== "connected" || view.managed) return null;
  if (view.projectId === null) return null;
  return {
    tone: "warning",
    size: "sm",
    title: "Disconnect this project",
    description:
      "Removes the link to the project. Your environments keep running on AntelopeJS Cloud; reconnect at any time.",
    actions: [
      {
        label: "Disconnect",
        color: "warning",
        target: post(CONNECTION_ROUTES.disconnect, "Project disconnected"),
        confirm: {
          title: "Disconnect this project?",
          description:
            "Nothing is deleted on AntelopeJS Cloud: your environments keep running. The sign-in is kept.",
          icon: "i-ph-link-break",
          color: "warning",
          confirmLabel: "Disconnect",
        },
      },
    ],
  };
}

/** The Sign out row of the danger zone, while the workspace is signed in. */
export function signOutBanner(view: ConnectionView): BannerContent | null {
  if (view.state !== "connected" || view.managed) return null;
  return {
    tone: "error",
    size: "sm",
    title: "Sign out of AntelopeJS Cloud",
    description:
      "Deletes the token this server stores. Revoke it from your AntelopeJS Cloud profile as well.",
    actions: [
      {
        label: "Sign out",
        color: "error",
        target: post(
          CONNECTION_ROUTES.signOut,
          "Signed out of AntelopeJS Cloud",
        ),
        confirm: {
          title: "Sign out of AntelopeJS Cloud?",
          description:
            "This DMS forgets the project and the workspace token. Nothing is deleted on AntelopeJS Cloud.",
          icon: "i-ph-sign-out",
          color: "error",
          confirmLabel: "Sign out",
        },
      },
    ],
  };
}

const BLOCKED_PROJECT_DIALOGS = {
  missing: {
    title: "AntelopeJS Cloud did not list the projects",
    description: "Try again in a moment.",
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "This sign-in can't list the projects of the workspace.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
  },
} as const;

/** The dialog the Choose project button would open on a connection AntelopeJS Cloud manages. */
export function managedProjectDialog(): ConfirmDialogSerialized {
  return serializeConfirmDialog({
    title: MANAGED_BY_CLOUD,
    description:
      "The project of a development environment is the one AntelopeJS Cloud made it for.",
    blocked: true,
  });
}

/** The dialog the Choose project button opens: the workspace's projects. */
export function projectDialog(
  projects: CloudRead<CloudProjects> | undefined,
): ConfirmDialogSerialized {
  if (projects === undefined) {
    return serializeConfirmDialog({
      title: "Not connected to AntelopeJS Cloud",
      description: "Connect this DMS before you choose a project.",
      blocked: true,
    });
  }
  if (projects.kind === "revoked") {
    return serializeConfirmDialog({
      ...revokedNotice(projects, {
        description: "Sign in again to choose a project.",
      }),
      blocked: true,
    });
  }
  if (projects.kind !== "ok") {
    return serializeConfirmDialog({
      ...BLOCKED_PROJECT_DIALOGS[projects.kind],
      blocked: true,
    });
  }
  if (projects.value.projects.length === 0) {
    return serializeConfirmDialog({
      title: "This workspace has no project yet",
      description: "Create a project in AntelopeJS Cloud, then choose it here.",
      blocked: true,
    });
  }
  return serializeConfirmDialog({
    title: "Choose the project",
    description: "This DMS publishes to the project you choose.",
    icon: "i-ph-folder-simple",
    confirmLabel: "Use this project",
    fields: [
      {
        id: "projectId",
        label: "Project",
        required: true,
        type: new DefaultDataTypes.SelectType({
          items: projects.value.projects.map(({ id, slug }) => ({
            label: slug,
            value: id,
          })),
        }),
      },
    ],
  });
}
