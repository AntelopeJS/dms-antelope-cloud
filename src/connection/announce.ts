import { PublishMessage } from "@antelopejs/interface-dms/realtime";

/** The realtime topic the Connection page's blocks read their routes again on. */
export const CONNECTION_TOPIC = "antelope-cloud.connection";

const PROJECT_TOPIC = "antelope-cloud.project";

/** The topics a page about the project follows: its connection and the project itself. */
export const PROJECT_TOPICS = [CONNECTION_TOPIC, PROJECT_TOPIC];

/** Tells the tenant's open Connection pages that its connection changed. */
export function announce(tenantId: string): Promise<void> {
  return PublishMessage(CONNECTION_TOPIC, "changed", { tenantId });
}

/** Tells the tenant's open pages that its project, environments or setup changed. */
export function announceProject(tenantId: string): Promise<void> {
  return PublishMessage(PROJECT_TOPIC, "changed", { tenantId });
}
