import type { NullPrototype } from "../null-prototype";
import { HTTPResult } from "@antelopejs/interface-api";
import {
  Guard,
  type GuardFallback,
} from "@antelopejs/interface-dms/base/guard";
import { CONNECTION_TOPIC } from "../connection/announce";
import type { CloudRead } from "../connection/cloud";
import { readConnection, type ActiveConnection } from "../connection/current";
import { revokedError, type RevokedError } from "../connection/revoked";
import { modulePageSlug } from "./slugs";

/** A signed-in workspace and the project its pages read. */
export interface ProjectAccess {
  readonly connection: ActiveConnection;
  readonly projectId: string;
}

/** What a project page's `Guard` reads: open, or closed with the empty state that says why. */
export interface ProjectGate {
  readonly ready: boolean;
  readonly emptyState?: GuardFallback;
}

/** A refusal the dashboard shows: its `message` is a key of the frontend's catalog. */
export type RefusalKey =
  | "not_connected"
  | "project_required"
  | RevokedError
  | "cloud_forbidden"
  | "unknown_project"
  | "cloud_unreachable"
  | "rollback_not_found"
  | "rollback_serving"
  | "rollback_in_progress"
  | "rollback_missing_revision"
  | "rollback_partial";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;
const MESSAGE_KEY_PREFIX = "$dms_antelope_cloud.errors.";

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

const READ_REFUSALS: NullPrototype<
  Readonly<Record<Exclude<FailedRead["kind"], "revoked">, RefusalKey>>
> = {
  __proto__: null,
  missing: "unknown_project",
  forbidden: "cloud_forbidden",
  unreachable: "cloud_unreachable",
};

const REFUSAL_STATUS = new Map<RefusalKey, number>([
  ["project_required", HTTP_BAD_REQUEST],
  ["unknown_project", HTTP_UNPROCESSABLE],
  ["cloud_unreachable", HTTP_BAD_GATEWAY],
]);

/** The refusal the dashboard shows for `key`, 409 unless the key says otherwise. */
export function refuse(key: RefusalKey): HTTPResult {
  return new HTTPResult(REFUSAL_STATUS.get(key) ?? HTTP_CONFLICT, {
    error: key,
    message: `${MESSAGE_KEY_PREFIX}${key}`,
  });
}

/**
 * The refusal for a Cloud read that gave no value. A refused token reads as
 * a revoked sign-in, or as the refused token of a development environment.
 */
export function refuseRead(read: FailedRead): HTTPResult {
  return refuse(
    read.kind === "revoked" ? revokedError(read) : READ_REFUSALS[read.kind],
  );
}

/** The stored sign-in and its project, or null when either is missing. */
export async function projectAccess(
  tenantId: string,
): Promise<ProjectAccess | null> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected" || stored.projectId === null) return null;
  return { connection: stored, projectId: stored.projectId };
}

/**
 * The stored sign-in and its project, for a route that changes something.
 *
 * @throws The `not_connected` or `project_required` refusal.
 */
export async function requireProject(tenantId: string): Promise<ProjectAccess> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected") throw refuse("not_connected");
  if (stored.projectId === null) throw refuse("project_required");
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
