import type { HTTPResult } from "@antelopejs/interface-api";
import {
  Guard,
  type GuardFallback,
} from "@antelopejs/interface-dms/base/guard";
import { CONNECTION_TOPIC } from "../connection/announce";
import type { CloudRead } from "../connection/cloud";
import { readConnection } from "../connection/current";
import {
  type CloudRefusals,
  cloudRefusal,
  type LinkedProject,
  refuse,
  unprocessable,
} from "../connection/refusals";
import { modulePageSlug } from "./slugs";

/** What a project page's `Guard` reads: open, or closed with the empty state that says why. */
export interface ProjectGate {
  readonly ready: boolean;
  readonly emptyState?: GuardFallback;
}

const OPEN_CONNECTION = [
  { label: "Open Connection", to: modulePageSlug("connection") },
];

const NOT_CONNECTED: ProjectGate = {
  ready: false,
  emptyState: {
    title: "Not connected to AntelopeJS Cloud",
    description:
      "Sign this DMS in to an AntelopeJS Cloud workspace on the Connection page.",
    icon: "i-ph-plugs-connected",
    actions: OPEN_CONNECTION,
  },
};

const NO_PROJECT: ProjectGate = {
  ready: false,
  emptyState: {
    title: "No project chosen",
    description:
      "Choose the AntelopeJS Cloud project this DMS publishes on the Connection page.",
    icon: "i-ph-folder-simple",
    actions: OPEN_CONNECTION,
  },
};

type FailedRead = Exclude<CloudRead<unknown>, { kind: "ok" }>;

const PROJECT_READ: CloudRefusals = {
  missing: unprocessable("unknown_project"),
};

/**
 * The refusal for a Cloud read that gave no value. A refused token reads as
 * a revoked sign-in, or as the refused token of a development environment.
 */
export function refuseRead(read: FailedRead): HTTPResult {
  return refuse(cloudRefusal(read, PROJECT_READ));
}

/** The stored sign-in and its project, or null when either is missing. */
export async function projectAccess(
  tenantId: string,
): Promise<LinkedProject | null> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected" || stored.projectId === null) return null;
  return { connection: stored, projectId: stored.projectId };
}

/** Open once the workspace is signed in with a project chosen, else why not. */
export async function readProjectGate(tenantId: string): Promise<ProjectGate> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") return NOT_CONNECTED;
  return stored.projectId === null ? NO_PROJECT : { ready: true };
}

/** The `Guard` a project page puts first, reading its gate route at `fetchUrl`. */
export function projectGuard(fetchUrl: string) {
  return Guard({
    fetchUrl,
    field: "ready",
    realtimeTopic: CONNECTION_TOPIC,
    fallback: NOT_CONNECTED.emptyState,
  });
}
