import { setTimeout as sleep } from "node:timers/promises";
import type { SseEvent } from "@antelopejs/cloud-sdk";
import { PublishMessage } from "@antelopejs/interface-dms/realtime";
import { z } from "zod";
import { readCloud } from "../connection/cloud";
import type { ActiveConnection } from "../connection/current";
import { dropReadsInFlight } from "../connection/shared-reads";
import { isTerminal, parseStatus } from "./lifecycle";

/** The realtime topic the deployment pages' blocks read their routes again on. */
export const DEPLOYMENTS_TOPIC = "antelope-cloud.deployments";

const MAX_FOLLOWED_PER_TENANT = 10;
const MAX_FOLLOW_MS = 2 * 60 * 60 * 1000;
const RECONNECT_DELAYS_MS = [250, 1_000, 5_000] as const;

const progressSchema = z.object({
  status: z.string().optional(),
  position: z.number().optional(),
});

interface Follower {
  readonly tenantId: string;
  readonly controller: AbortController;
}

const FOLLOWERS = new Map<string, Follower>();

interface Published {
  last: string | null;
}

type StreamEnd = "terminal" | "dropped";

/** Tells the tenant's open deployment pages to read their routes again. */
export function announceDeployments(tenantId: string): Promise<void> {
  dropReadsInFlight();
  return PublishMessage(DEPLOYMENTS_TOPIC, "changed", { tenantId });
}

function followerKey(tenantId: string, deploymentId: string): string {
  return JSON.stringify([tenantId, deploymentId]);
}

function followedBy(tenantId: string): number {
  let count = 0;
  for (const follower of FOLLOWERS.values()) {
    if (follower.tenantId === tenantId) count += 1;
  }
  return count;
}

function changeOf(progress: z.infer<typeof progressSchema>): string | null {
  if (progress.status !== undefined) return `status:${progress.status}`;
  if (progress.position !== undefined) return `position:${progress.position}`;
  return null;
}

async function readProgress(
  tenantId: string,
  events: AsyncIterable<SseEvent>,
  published: Published,
): Promise<StreamEnd> {
  for await (const event of events) {
    const progress = progressSchema.safeParse(event.data).data ?? {};
    const change = changeOf(progress);
    if (change !== null && change !== published.last) {
      published.last = change;
      await announceDeployments(tenantId);
    }
    const { status } = progress;
    if (status !== undefined && isTerminal(parseStatus(status))) {
      return "terminal";
    }
  }
  return "dropped";
}

async function followOne(
  tenantId: string,
  connection: ActiveConnection,
  deploymentId: string,
  signal: AbortSignal,
): Promise<void> {
  const published: Published = { last: null };
  for (let attempt = 0; !signal.aborted; attempt += 1) {
    const read = await readCloud(
      connection,
      (api) =>
        readProgress(tenantId, api.progress(deploymentId, signal), published),
      { signal },
    );
    if (
      read.kind === "revoked" ||
      read.kind === "missing" ||
      read.kind === "forbidden"
    ) {
      return;
    }
    if (read.kind === "ok" && read.value === "terminal") return;
    const delay =
      RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
    await sleep(delay, undefined, { signal }).catch(() => undefined);
  }
}

/**
 * Follows each deployment in `deploymentIds` that the tenant does not follow
 * yet: holds its Cloud progress stream and publishes {@link DEPLOYMENTS_TOPIC}
 * to the tenant when its status or queue position changes. Idempotent, so
 * every read of a route calls it with the deployments it saw still running.
 * A follower stops once its deployment ended, the sign-in is refused or not
 * allowed to read it, or the deployment is gone, after 2 hours, or on
 * {@link stopFollowing}; a dropped stream is opened again. At most 10 deployments per tenant are followed;
 * the others wait for a later read.
 */
export function follow(
  tenantId: string,
  connection: ActiveConnection,
  deploymentIds: readonly string[],
): void {
  for (const deploymentId of deploymentIds) {
    const key = followerKey(tenantId, deploymentId);
    if (FOLLOWERS.has(key) || followedBy(tenantId) >= MAX_FOLLOWED_PER_TENANT) {
      continue;
    }
    const controller = new AbortController();
    const lifetime = setTimeout(() => controller.abort(), MAX_FOLLOW_MS);
    lifetime.unref();
    FOLLOWERS.set(key, { tenantId, controller });
    void followOne(tenantId, connection, deploymentId, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(lifetime);
        if (FOLLOWERS.get(key)?.controller === controller)
          FOLLOWERS.delete(key);
      });
  }
}

/** Stops the tenant's followers, or every follower without a tenant. */
export function stopFollowing(tenantId?: string): void {
  for (const [key, follower] of FOLLOWERS) {
    if (tenantId === undefined || follower.tenantId === tenantId) {
      follower.controller.abort();
      FOLLOWERS.delete(key);
    }
  }
}
