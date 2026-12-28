import { PublishMessage } from "@antelopejs/interface-dms/realtime";
import { dropReadsInFlight } from "./shared-reads";

/** The realtime topic the Connection page's blocks read their routes again on. */
export const CONNECTION_TOPIC = "antelope-cloud.connection";

/** The realtime topic of the project itself, its environments and its setup. */
export const PROJECT_TOPIC = "antelope-cloud.project";

/** The topics a page about the project follows: its connection and the project itself. */
export const PROJECT_TOPICS = [CONNECTION_TOPIC, PROJECT_TOPIC];

/** Tells the tenant's open Connection pages that its connection changed. */
export function announce(tenantId: string): Promise<void> {
  dropReadsInFlight();
  return PublishMessage(CONNECTION_TOPIC, "changed", { tenantId });
}

/** Tells the tenant's open pages that its project, environments or setup changed. */
export function announceProject(tenantId: string): Promise<void> {
  dropReadsInFlight();
  return PublishMessage(PROJECT_TOPIC, "changed", { tenantId });
}
