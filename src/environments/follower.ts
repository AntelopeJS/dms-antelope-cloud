import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { announceProject } from "../connection/announce";
import { type CloudRead, readCloud } from "../connection/cloud";
import { readConnection } from "../connection/current";

/** What a follower checks each read of the environment it follows against. */
export interface FollowedPromotion {
  /** The commit the promotion put on the environment. */
  readonly commit: string;
  /** When the follower gives up, in milliseconds since the epoch. */
  readonly deadline: number;
}

interface Follower extends FollowedPromotion {
  readonly tenantId: string;
  readonly environmentId: string;
  seen: string;
  timer: NodeJS.Timeout | undefined;
}

const ENDED = new Set<EnvironmentDeployment["status"]>(["failed", "cancelled"]);
const MISSING: CloudRead<never> = { kind: "missing" };
const UNREACHABLE: CloudRead<never> = { kind: "unreachable" };

const followers = new Map<string, Follower>();

/**
 * Whether a follower reads the environment again after `read`, at `now`. It
 * stops once the environment serves the promoted commit, once a deployment of
 * that commit failed or was cancelled, past its deadline, and once AntelopeJS
 * Cloud refuses the token or no longer knows the environment.
 */
export function followNext(
  read: CloudRead<EnvironmentDetail>,
  promotion: FollowedPromotion,
  now: number,
): "follow" | "stop" {
  if (
    read.kind === "revoked" ||
    read.kind === "missing" ||
    read.kind === "forbidden"
  ) {
    return "stop";
  }
  if (now >= promotion.deadline) return "stop";
  if (read.kind === "unreachable") return "follow";
  const { serving, target } = read.value;
  if (serving?.commit === promotion.commit) return "stop";
  return target?.commit === promotion.commit && ENDED.has(target.status)
    ? "stop"
    : "follow";
}

function keyOf({
  tenantId,
  environmentId,
}: Pick<Follower, "tenantId" | "environmentId">): string {
  return JSON.stringify([tenantId, environmentId]);
}

function fingerprint({ serving, target }: EnvironmentDetail): string {
  return JSON.stringify([serving?.id, target?.id, target?.status]);
}

function isFollowed(follower: Follower): boolean {
  return followers.get(keyOf(follower)) === follower;
}

async function readFollowed(
  follower: Follower,
): Promise<CloudRead<EnvironmentDetail>> {
  const stored = await readConnection(follower.tenantId);
  if (stored?.state !== "connected" || stored.projectId === null) {
    return MISSING;
  }
  const { projectId } = stored;
  return readCloud(stored, (api) =>
    api.environments.read(projectId, follower.environmentId),
  );
}

async function check(follower: Follower): Promise<"follow" | "stop"> {
  const read = await readFollowed(follower);
  if (!isFollowed(follower)) return "stop";
  const seen = read.kind === "ok" ? fingerprint(read.value) : follower.seen;
  if (seen !== follower.seen) {
    follower.seen = seen;
    await announceProject(follower.tenantId);
  }
  return followNext(read, follower, Date.now());
}

function schedule(follower: Follower): void {
  follower.timer = setTimeout(
    () => void step(follower),
    cloudSettings().promotionFollow.intervalMs,
  );
}

async function step(follower: Follower): Promise<void> {
  const next = await check(follower).catch(() =>
    followNext(UNREACHABLE, follower, Date.now()),
  );
  if (!isFollowed(follower)) return;
  if (next === "stop") followers.delete(keyOf(follower));
  else schedule(follower);
}

/**
 * Follows the deployment that the promotion of `commit` to `target` starts:
 * reads the environment through the tenant's stored connection, and tells
 * the tenant's open pages each time what it targets or serves changes, until
 * {@link followNext} stops. Replaces the follower of an earlier promotion to
 * the same environment.
 */
export function followPromotion(
  tenantId: string,
  target: EnvironmentDetail,
  commit: string,
): void {
  const follower: Follower = {
    tenantId,
    environmentId: target.id,
    commit,
    deadline: Date.now() + cloudSettings().promotionFollow.limitMs,
    seen: fingerprint(target),
    timer: undefined,
  };
  const key = keyOf(follower);
  clearTimeout(followers.get(key)?.timer);
  followers.set(key, follower);
  schedule(follower);
}

/**
 * Whether a follower still follows the promotion of `commit` to the
 * environment `environmentId` of the tenant: AntelopeJS Cloud may not have
 * started the deployment of a pushed commit yet.
 */
export function isFollowing(
  tenantId: string,
  environmentId: string,
  commit: string,
): boolean {
  const follower = followers.get(keyOf({ tenantId, environmentId }));
  return follower?.commit === commit && Date.now() < follower.deadline;
}

/** Stops every follower, as the module stops. */
export function stopFollowingPromotions(): void {
  for (const { timer } of followers.values()) clearTimeout(timer);
  followers.clear();
}
