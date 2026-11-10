import type { FailureReason, StoredConnection } from "./store";

/**
 * What the Connection page may know of a tenant's connection: the stored
 * document without its secrets.
 */
export type ConnectionView =
  | { state: "disconnected" }
  | {
      state: "pending";
      userCode: string;
      verificationUri: string;
      verificationUriComplete: string;
      startedAt: Date;
      expiresAt: Date;
    }
  | { state: "failed"; reason: FailureReason }
  | {
      state: "connected";
      workspace: { id: string; name: string | null };
      projectId: string | null;
      connectedBy: string;
      connectedAt: Date;
    };

/**
 * The view of a stored connection at `now`. A sign-in still pending past its
 * expiry reads as expired, before the poller records it.
 */
export function toView(
  stored: StoredConnection | undefined,
  now: Date,
): ConnectionView {
  if (!stored) return { state: "disconnected" };
  if (stored.state === "failed") {
    return { state: "failed", reason: stored.reason };
  }
  if (stored.state === "pending") {
    if (stored.expiresAt <= now) return { state: "failed", reason: "expired" };
    return {
      state: "pending",
      userCode: stored.userCode,
      verificationUri: stored.verificationUri,
      verificationUriComplete: stored.verificationUriComplete,
      startedAt: stored.startedAt,
      expiresAt: stored.expiresAt,
    };
  }
  return {
    state: "connected",
    workspace: { id: stored.workspaceId, name: stored.workspaceName },
    projectId: stored.projectId,
    connectedBy: stored.connectedBy,
    connectedAt: stored.connectedAt,
  };
}
