import { cloudSettings } from "../config";
import {
  type ConnectedConnection,
  connections,
  type StoredConnection,
} from "./store";

/**
 * The connection of a DMS that runs in an AntelopeJS Cloud development
 * environment: Cloud gave it a token and a project through the module's
 * options, so nothing of it is stored and no token is held here.
 */
export interface ManagedConnection {
  /** The id of the DMS workspace (tenant). */
  readonly _id: string;
  readonly state: "connected";
  readonly managed: true;
  /** The project the token is limited to. */
  readonly projectId: string;
}

/** What a DMS workspace reads when it is connected: a stored sign-in, or the managed connection. */
export type ActiveConnection = ConnectedConnection | ManagedConnection;

/** What a DMS workspace's connection reads as: what is stored, or the managed connection. */
export type CurrentConnection = StoredConnection | ManagedConnection;

/** Whether the connection is the managed one, whose token the options hold. */
export function isManaged(
  connection: CurrentConnection,
): connection is ManagedConnection {
  return "managed" in connection;
}

/**
 * The tenant's connection: the managed one, whatever is stored, when the
 * module runs in a Cloud development environment, else what the tenant stored
 * or `undefined` when it has none.
 */
export async function readConnection(
  tenantId: string,
): Promise<CurrentConnection | undefined> {
  const { managed } = cloudSettings();
  if (managed) {
    return {
      _id: tenantId,
      state: "connected",
      managed: true,
      projectId: managed.projectId,
    };
  }
  return connections().read(tenantId);
}
