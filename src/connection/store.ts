import {
  BasicDataModel,
  Field,
  GetModel,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { z } from "zod";
import type { Sealed } from "./seal";

/** The database schema the module owns. */
export const SCHEMA_NAME = "antelope-cloud";

const CONNECTIONS_TABLE = "connections";

const sealedSchema = z.object({
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
});

const FAILURE_REASONS = ["denied", "expired"] as const;

/** Why a device sign-in ended without a token. */
export type FailureReason = (typeof FAILURE_REASONS)[number];

const pendingSchema = z.object({
  _id: z.string(),
  state: z.literal("pending"),
  device: sealedSchema,
  userCode: z.string(),
  verificationUri: z.string(),
  verificationUriComplete: z.string(),
  expiresAt: z.date(),
  intervalS: z.number(),
  startedBy: z.string(),
  startedAt: z.date(),
});

const connectedSchema = z.object({
  _id: z.string(),
  state: z.literal("connected"),
  token: sealedSchema,
  workspaceId: z.string(),
  workspaceName: z.string().nullable(),
  projectId: z.string().nullable(),
  connectedBy: z.string(),
  connectedAt: z.date(),
});

const failedSchema = z.object({
  _id: z.string(),
  state: z.literal("failed"),
  reason: z.enum(FAILURE_REASONS),
  at: z.date(),
});

const storedConnectionSchema = z.discriminatedUnion("state", [
  pendingSchema,
  connectedSchema,
  failedSchema,
]);

/**
 * What the module stores for one DMS workspace (tenant), whose id is `_id`.
 * No document means the workspace is not connected. `device` and `token` are
 * sealed for the tenant: until it is approved, a device code is worth a token.
 */
export type StoredConnection = z.infer<typeof storedConnectionSchema>;

/** A device sign-in waiting for its approval. */
export type PendingConnection = z.infer<typeof pendingSchema>;

/** A workspace signed in to Antelope Cloud. */
export type ConnectedConnection = z.infer<typeof connectedSchema>;

/**
 * The connections table. A row is a {@link StoredConnection}: the class
 * declares the fields the model's queries read or write.
 */
@RegisterTable(CONNECTIONS_TABLE, SCHEMA_NAME)
class ConnectionRow extends Table {
  @Field("string")
  declare state: StoredConnection["state"];

  @Field({ iv: "string", tag: "string", data: "string" })
  declare device?: Sealed;

  @Field("number")
  declare intervalS?: number;

  @Field("string")
  declare projectId?: string | null;
}

/** Reads and writes the connection of each tenant. */
export class ConnectionModel extends BasicDataModel(
  ConnectionRow,
  CONNECTIONS_TABLE,
) {
  /** The tenant's connection, or `undefined` when it has none. */
  async read(tenantId: string): Promise<StoredConnection | undefined> {
    const row: unknown = await this.table.get(tenantId);
    return row ? storedConnectionSchema.parse(row) : undefined;
  }

  /** Every device sign-in still waiting, whatever its tenant. */
  async pending(): Promise<PendingConnection[]> {
    const rows: unknown[] = await this.table.filter((row) =>
      row.key("state").eq("pending"),
    );
    return rows.map((row) => pendingSchema.parse(row));
  }

  /** Stores `connection` in place of what its tenant had. */
  async put(connection: StoredConnection): Promise<void> {
    await this.table.insert(connection, { conflict: "replace" });
  }

  /**
   * Replaces the tenant's document with `next`, only while it is the pending
   * sign-in of `device`: a sign-in cancelled or started again meanwhile keeps
   * its result.
   */
  async settleFlow(device: Sealed, next: StoredConnection): Promise<void> {
    await this.flow(next._id, device).replace(next);
  }

  /** Sets the polling interval of the tenant's pending sign-in of `device`. */
  async slowFlow(
    tenantId: string,
    device: Sealed,
    intervalS: number,
  ): Promise<void> {
    await this.flow(tenantId, device).update({ intervalS });
  }

  /** Sets the project of the tenant's connection, `null` for none, while it is signed in. */
  async setProject(tenantId: string, projectId: string | null): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("state").eq("connected")),
      )
      .update({ projectId });
  }

  /** Deletes the tenant's sign-in when it is pending or failed. */
  async removeUnconnected(tenantId: string): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("state").ne("connected")),
      )
      .delete();
  }

  private flow(tenantId: string, device: Sealed) {
    return this.table.filter((row) =>
      row
        .key("_id")
        .eq(tenantId)
        .and(row.key("state").eq("pending"))
        .and(row.key("device").key("data").eq(device.data)),
    );
  }
}

/** The connection model of the module's schema. */
export function connections(): ConnectionModel {
  return GetModel(ConnectionModel);
}
