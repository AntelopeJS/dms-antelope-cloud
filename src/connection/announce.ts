import { PublishMessage } from "@antelopejs/interface-dms/realtime";

/** The realtime topic the Connection page's blocks read their routes again on. */
export const CONNECTION_TOPIC = "antelope-cloud.connection";

/** Tells the tenant's open Connection pages that its connection changed. */
export function announce(tenantId: string): Promise<void> {
  return PublishMessage(CONNECTION_TOPIC, "changed", { tenantId });
}
