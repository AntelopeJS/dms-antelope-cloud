import type { Repository } from "../connection/repository";
import { revokedSummary } from "../connection/revoked";
import type { ConnectionView } from "../connection/view";
import type { DashboardBuild } from "../dashboard/dockerfile";
import type { AppAddress } from "../environments/address";
import type { AppStorage } from "./storage";
import type { EnvironmentDeploy } from "./deploy";
import { blocking, type EnvironmentLacks } from "./lacks";
import { lacksText } from "./lacks-text";
import type { StoredSetup } from "./store";

/** The project the first-run setup puts online, as its steps name it. */
export interface SetupProject {
  readonly slug: string;
  /** `null` when AntelopeJS Cloud did not say. */
  readonly region: string | null;
  /** Whether applying the plan creates it. */
  readonly isNew: boolean;
}

/**
 * What the project builds on AntelopeJS Cloud, against the repository this
 * DMS works on, for a connection AntelopeJS Cloud manages, whose repository
 * only a member of the workspace can change: it matches (`matches`), or it
 * is another one or none (`differs`, `linked` being `null` for none). A
 * connection that links the repository itself has nothing to check
 * (`unchecked`).
 */
export type RepositoryLink =
  | { readonly kind: "unchecked" | "matches" }
  | { readonly kind: "differs"; readonly linked: string | null };

/**
 * What AntelopeJS Cloud holds of what the plan puts in the environments it
 * fills: the plan fills none (`unchecked`), AntelopeJS Cloud did not say
 * (`unread`), or what each environment still lacks (`read`).
 */
export type SetupLacks =
  | { readonly kind: "unchecked" | "unread" }
  | {
      readonly kind: "read";
      readonly environments: readonly EnvironmentLacks[];
      /** What the apply asks AntelopeJS Cloud to build once the services exist. */
      readonly deploys: readonly EnvironmentDeploy[];
    };

/** What the first-run setup's steps are derived from. */
export interface SetupFacts {
  readonly connection: ConnectionView;
  /** Whether AntelopeJS Cloud refused the credential of the connection. */
  readonly revoked: boolean;
  /** `null` until the owner chooses one, here or on the Connection page. */
  readonly project: SetupProject | null;
  /** The repository the module publishes. */
  readonly repository: Repository;
  /** The project the plan was last applied to, `null` before. */
  readonly appliedTo: string | null;
  /** The address the project's config lets its app have on AntelopeJS Cloud. */
  readonly address: AppAddress;
  /**
   * How the dashboard of the project is built on AntelopeJS Cloud, `null`
   * when its work tree has no `frontend.Dockerfile`.
   */
  readonly dashboard: DashboardBuild | null;
  /** What the project's app keeps its files on, as its config says. */
  readonly storage: AppStorage;
  /** Whether the project builds the repository this DMS works on. */
  readonly repositoryLink: RepositoryLink;
  /** What the environments the plan fills still lack. */
  readonly lacks: SetupLacks;
  /** Whether a step of the last apply failed. */
  readonly failed: boolean;
}

/** Where a step stands: behind, the one to do now, or waiting on an earlier one. */
export type StepStatus = "done" | "current" | "blocked";

/** One step of the first-run setup, as the page lists it. */
export interface SetupStep {
  readonly id: SetupStepId;
  readonly label: string;
  readonly status: StepStatus;
  readonly summary: string;
}

interface StepDefinition {
  readonly id: string;
  readonly label: string;
  isDone(facts: SetupFacts): boolean;
  summary(facts: SetupFacts): string;
}

function connectSummary({ connection, revoked }: SetupFacts): string {
  if (connection.state === "connected") {
    if (revoked) return revokedSummary(connection);
    if (connection.managed) return "Managed by AntelopeJS Cloud";
    const { id, name } = connection.workspace;
    const workspace = name ?? id;
    return connection.connectedBy === null
      ? workspace
      : `${workspace} · ${connection.connectedBy}`;
  }
  if (connection.state === "pending") return "Waiting for approval";
  if (connection.state === "failed") return "The sign-in did not finish";
  return "Sign in with your AntelopeJS Cloud account";
}

function projectSummary({ project }: SetupFacts): string {
  if (!project) return "Create one, or link one the workspace has";
  return [project.slug, project.region, project.isNew ? "new" : null]
    .filter(Boolean)
    .join(" · ");
}

function repositorySummary({ repository, repositoryLink }: SetupFacts): string {
  const { remote, branch } = repository;
  if (!remote?.webUrl) return "No GitHub remote";
  if (repositoryLink.kind === "differs") {
    return `AntelopeJS Cloud builds ${repositoryLink.linked ?? "no repository"}, this DMS works on ${remote.label}`;
  }
  return branch ? `${remote.label} · ${branch}` : remote.label;
}

/** The environments that lack something that stops them. */
export function lackingOf({ lacks }: SetupFacts): EnvironmentLacks[] {
  if (lacks.kind !== "read") return [];
  return lacks.environments
    .map(({ name, lacks: found }) => ({ name, lacks: blocking(found) }))
    .filter(({ lacks: found }) => found.length > 0);
}

/** Whether the plan was applied to the project the connection reaches. */
export function wasApplied({ connection, appliedTo }: SetupFacts): boolean {
  return (
    connection.state === "connected" &&
    appliedTo !== null &&
    appliedTo === connection.projectId
  );
}

/**
 * Whether the plan was applied and AntelopeJS Cloud holds what it names: an
 * environment that lacks a service, a database or a variable it needs, or
 * that AntelopeJS Cloud did not answer for, is not done, nor is a plan whose
 * last apply had a step refused.
 */
function isApplied(facts: SetupFacts): boolean {
  return (
    wasApplied(facts) &&
    !facts.failed &&
    facts.lacks.kind !== "unread" &&
    lackingOf(facts).length === 0
  );
}

/** Why an applied plan is not done: what AntelopeJS Cloud does not hold. */
function unfinishedText(facts: SetupFacts): string {
  if (facts.lacks.kind === "unread") {
    return "AntelopeJS Cloud did not answer, so what the environments hold is not confirmed";
  }
  return [
    lacksText(lackingOf(facts)),
    facts.failed ? "AntelopeJS Cloud refused a step of the last apply." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What the first apply does, by the kind of project it puts online. */
function applyText({ connection, project }: SetupFacts): string {
  if (connection.state === "connected" && connection.managed) {
    return "Creates what the environments of the project lack";
  }
  return project?.isNew === false
    ? "Creates the environments you add and links the repository"
    : "Creates the project, its environments and the repository link";
}

const STEPS = [
  {
    id: "connect",
    label: "Connect",
    isDone: ({ connection, revoked }) =>
      connection.state === "connected" && !revoked,
    summary: connectSummary,
  },
  {
    id: "project",
    label: "Project",
    isDone: ({ project }) => project !== null,
    summary: projectSummary,
  },
  {
    id: "repository",
    label: "Repository",
    isDone: ({ repository, repositoryLink }) =>
      Boolean(repository.remote?.webUrl) && repositoryLink.kind !== "differs",
    summary: repositorySummary,
  },
  {
    id: "plan",
    label: "Plan",
    isDone: isApplied,
    summary: (facts) => {
      if (isApplied(facts)) return "Applied";
      return wasApplied(facts)
        ? unfinishedText(facts)
        : "Review what AntelopeJS Cloud creates";
    },
  },
  {
    id: "apply",
    label: "Apply",
    isDone: isApplied,
    summary: (facts) => {
      if (isApplied(facts)) {
        return "Done: running it again creates only what is missing";
      }
      return wasApplied(facts)
        ? `Applied: run it again to create what is missing. ${unfinishedText(facts)}`
        : applyText(facts);
    },
  },
  {
    id: "done",
    label: "Done",
    isDone: isApplied,
    summary: (facts) => {
      if (!facts.project) return "Once the plan is applied";
      if (isApplied(facts)) {
        return `${facts.project.slug} is ready on AntelopeJS Cloud`;
      }
      return wasApplied(facts)
        ? `${facts.project.slug} is not ready. ${unfinishedText(facts)}`
        : "Once the plan is applied";
    },
  },
] as const satisfies readonly StepDefinition[];

/** A step of the first-run setup. */
export type SetupStepId = (typeof STEPS)[number]["id"];

/**
 * The six steps of the first-run setup, in order. The first step not done is
 * the current one; every step after it waits on it, whatever its own facts.
 */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  let reached = true;
  return STEPS.map(({ id, label, isDone, summary }) => {
    const done = reached && isDone(facts);
    const status: StepStatus = done ? "done" : reached ? "current" : "blocked";
    reached = done;
    return { id, label, status, summary: summary(facts) };
  });
}

/** The step to do now, or `done` once every step is. */
export function currentStep(steps: readonly SetupStep[]): SetupStepId {
  return steps.find(({ status }) => status === "current")?.id ?? "done";
}

/** What the first-run setup stands on: its facts, what the owner chose, and its steps. */
export interface SetupState {
  readonly facts: SetupFacts;
  readonly setup: StoredSetup | undefined;
  readonly steps: readonly SetupStep[];
}
