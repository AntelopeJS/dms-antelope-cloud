import type { Repository } from "../connection/repository";
import type { ConnectionView } from "../connection/view";
import type { DashboardBuild } from "../dashboard/dockerfile";
import type { AppAddress } from "../environments/address";
import type { AppStorage } from "./storage";
import type { StoredSetup } from "./store";

/** The project the first-run setup puts online, as its steps name it. */
export interface SetupProject {
  readonly slug: string;
  /** `null` when AntelopeJS Cloud did not say. */
  readonly region: string | null;
  /** Whether applying the plan creates it. */
  readonly isNew: boolean;
}

/** What the first-run setup's steps are derived from. */
export interface SetupFacts {
  readonly connection: ConnectionView;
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

function connectSummary({ connection }: SetupFacts): string {
  if (connection.state === "connected") {
    if (connection.managed) return "Managed by AntelopeJS Cloud";
    const { id, name } = connection.workspace;
    return `${name ?? id} · ${connection.connectedBy}`;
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

function repositorySummary({ repository }: SetupFacts): string {
  const { remote, branch } = repository;
  if (!remote?.webUrl) return "No GitHub remote";
  return branch ? `${remote.label} · ${branch}` : remote.label;
}

function isApplied({ connection, appliedTo }: SetupFacts): boolean {
  return (
    connection.state === "connected" &&
    appliedTo !== null &&
    appliedTo === connection.projectId
  );
}

const STEPS = [
  {
    id: "connect",
    label: "Connect",
    isDone: ({ connection }) => connection.state === "connected",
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
    isDone: ({ repository }) => Boolean(repository.remote?.webUrl),
    summary: repositorySummary,
  },
  {
    id: "plan",
    label: "Plan",
    isDone: isApplied,
    summary: (facts) =>
      isApplied(facts) ? "Applied" : "Review what AntelopeJS Cloud creates",
  },
  {
    id: "apply",
    label: "Apply",
    isDone: isApplied,
    summary: (facts) =>
      isApplied(facts)
        ? "Done: running it again creates only what is missing"
        : "Creates the project, its environments and the repository link",
  },
  {
    id: "done",
    label: "Done",
    isDone: isApplied,
    summary: (facts) =>
      isApplied(facts) && facts.project
        ? `${facts.project.slug} is ready on AntelopeJS Cloud`
        : "Once the plan is applied",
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
