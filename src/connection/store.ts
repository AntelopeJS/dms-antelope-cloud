import { IsDuplicateKeyError } from "@antelopejs/interface-database";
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

const actorSchema = z
  .union([
    z.object({ userId: z.string(), name: z.string() }),
    z.string().transform((name) => ({ userId: null, name })),
  ])
  .nullable();

/**
 * The DMS user who started or finished a sign-in, `null` once the user who
 * finished it is deleted. A bare name an earlier version stored reads with `userId: null`.
 */
export type Actor = z.infer<typeof actorSchema>;

const pendingSchema = z.object({
  _id: z.string(),
  state: z.literal("pending"),
  device: sealedSchema,
  userCode: z.string(),
  verificationUri: z.string(),
  verificationUriComplete: z.string(),
  expiresAt: z.date(),
  intervalS: z.number(),
  startedBy: actorSchema,
  startedAt: z.date(),
});

const connectedSchema = z.object({
  _id: z.string(),
  state: z.literal("connected"),
  token: sealedSchema,
  workspaceId: z.string(),
  workspaceName: z.string().nullable(),
  projectId: z.string().nullable(),
  connectedBy: actorSchema,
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
 * What the module stores for one DMS workspace (tenant), whose id is `_id`,
 * with `device` and `token` sealed for that tenant.
 */
export type StoredConnection = z.infer<typeof storedConnectionSchema>;

/** A device sign-in waiting for its approval. */
export type PendingConnection = z.infer<typeof pendingSchema>;

/** A workspace signed in to AntelopeJS Cloud. */
export type ConnectedConnection = z.infer<typeof connectedSchema>;

@RegisterTable(CONNECTIONS_TABLE, SCHEMA_NAME)
export class ConnectionRow extends Table {
  @Field("string")
  declare state: StoredConnection["state"];

  @Field({ iv: "string", tag: "string", data: "string" })
  declare device?: Sealed;

  @Field({ iv: "string", tag: "string", data: "string" })
  declare token?: Sealed;

  @Field("number")
  declare intervalS?: number;

  @Field("string")
  declare projectId?: string | null;

  @Field({ userId: "string", name: "string" })
  declare startedBy?: Actor;

  @Field({ userId: "string", name: "string" })
  declare connectedBy?: Actor;

  @Field("date")
  declare expiresAt?: Date;

  @Field("date")
  declare startedAt?: Date;

  @Field("date")
  declare connectedAt?: Date;

  @Field("date")
  declare at?: Date;
}

/**
 * The document a replace over a filter writes: without its `_id`, which the
 * PostgreSQL adapter refuses there. The row keeps the key it has.
 */
function replacement({ _id, ...document }: StoredConnection) {
  return document;
}

/** Reads and writes the connection of each tenant. */
export class ConnectionModel extends BasicDataModel(
  ConnectionRow,
  CONNECTIONS_TABLE,
) {
  /** The tenant's connection, or `undefined` when it has none. */
  async read(tenantId: string): Promise<StoredConnection | undefined> {
    const row: unknown = await this.table.get(tenantId).run();
    return row ? storedConnectionSchema.parse(row) : undefined;
  }

  /** Every device sign-in still waiting, whatever its tenant. */
  async pending(): Promise<PendingConnection[]> {
    const rows: unknown[] = await this.table
      .filter((row) => row.key("state").eq("pending"))
      .run();
    return rows.map((row) => pendingSchema.parse(row));
  }

  /**
   * Stores the tenant's new device sign-in in place of a pending or failed
   * one, or of the sign-in whose token is `revokedToken`. A tenant signed in
   * otherwise keeps its sign-in.
   *
   * @returns Whether the sign-in was stored.
   */
  async startFlow(
    pending: PendingConnection,
    revokedToken: Sealed | undefined,
  ): Promise<boolean> {
    try {
      await this.table.insert(pending).run();
      return true;
    } catch (error) {
      if (!IsDuplicateKeyError(error)) throw error;
    }
    const replaced = await this.table
      .filter((row) => {
        const unconnected = row.key("state").ne("connected");
        const replaceable = revokedToken
          ? unconnected.or(row.key("token").key("data").eq(revokedToken.data))
          : unconnected;
        return row.key("_id").eq(pending._id).and(replaceable);
      })
      .replace(replacement(pending))
      .run();
    return replaced > 0;
  }

  /**
   * Replaces the tenant's document with `next`, only while it is the pending
   * sign-in of `device`: a sign-in cancelled or started again meanwhile keeps
   * its result.
   */
  async settleFlow(device: Sealed, next: StoredConnection): Promise<void> {
    await this.flow(next._id, device).replace(replacement(next)).run();
  }

  /** Sets the polling interval of the tenant's pending sign-in of `device`. */
  async slowFlow(
    tenantId: string,
    device: Sealed,
    intervalS: number,
  ): Promise<void> {
    await this.flow(tenantId, device).update({ intervalS }).run();
  }

  /** Sets the project of the tenant's connection, `null` for none, while it is signed in. */
  async setProject(tenantId: string, projectId: string | null): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("state").eq("connected")),
      )
      .update({ projectId })
      .run();
  }

  /** Deletes the tenant's sign-in when it is pending or failed. */
  async removeUnconnected(tenantId: string): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("state").ne("connected")),
      )
      .delete()
      .run();
  }

  /**
   * Deletes the pending sign-ins the user started, whatever their tenant, so
   * that nobody can approve their codes any more. One an earlier version
   * stored names no user id, so it goes from `unnamedIn`, the workspaces the
   * user belonged to.
   *
   * @returns The tenants whose sign-in it deleted.
   */
  async removeStartedBy(
    userId: string,
    unnamedIn: readonly string[] = [],
  ): Promise<string[]> {
    const started = (await this.pending()).filter(({ _id, startedBy }) =>
      startedBy?.userId ? startedBy.userId === userId : unnamedIn.includes(_id),
    );
    for (const { _id, device } of started) {
      await this.flow(_id, device).delete().run();
    }
    return started.map(({ _id }) => _id);
  }

  /**
   * Erases the deleted user from the sign-ins they finished: `null` replaces
   * the actor of every row that holds their id, whatever its tenant. A bare
   * name an earlier version stored names no user id, so it goes from the rows
   * of `tenantIds`, the workspaces the user belonged to.
   */
  async forgetUser(
    userId: string,
    tenantIds: readonly string[],
  ): Promise<void> {
    await this.table
      .filter((row) => row.key("connectedBy").key("userId").eq(userId))
      .update({ connectedBy: null })
      .run();
    for (const tenantId of tenantIds) {
      await this.table
        .filter((row) =>
          row
            .key("_id")
            .eq(tenantId)
            .and(row.key("state").eq("connected"))
            .and(row.key("connectedBy").key("userId").default(null).eq(null)),
        )
        .update({ connectedBy: null })
        .run();
    }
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
