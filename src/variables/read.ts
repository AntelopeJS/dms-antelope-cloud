import { type CloudRead, readCloud } from "../connection/cloud";
import type { StoredConnection } from "../connection/store";
import {
  type CloudEnvironment,
  deriveRows,
  type EnvironmentVariables,
  type VariableRow,
} from "./model";
import { feedsOf, readProjectConfig } from "./project-config";

/**
 * What the Variables page can show: why it shows nothing (`disconnected`, no
 * project chosen, a cloud failure), or the project's environments and rows.
 */
export type VariablesRead =
  | { readonly kind: "disconnected" }
  | { readonly kind: "no_project" }
  | Exclude<CloudRead<never>, { kind: "ok" }>
  | {
      readonly kind: "ok";
      readonly environments: readonly CloudEnvironment[];
      readonly rows: readonly VariableRow[];
    };

/**
 * Reads every environment of the connection's project and the variables
 * Antelope Cloud lists for it, against the `envOverrides` of the project's
 * config file.
 */
export async function readVariables(
  stored: StoredConnection | undefined,
): Promise<VariablesRead> {
  if (stored?.state !== "connected") return { kind: "disconnected" };
  const { projectId } = stored;
  if (projectId === null) return { kind: "no_project" };
  const [listed, config] = await Promise.all([
    readCloud(stored, async (api) => {
      const { environments } = await api.readProject(projectId);
      return Promise.all(
        environments.map(
          async ({ id, name, services }): Promise<EnvironmentVariables> => ({
            environment: {
              id,
              name,
              services: services.map((service) => ({
                id: service.id,
                name: service.name,
              })),
            },
            variables: (await api.listVariables(projectId, id)).variables,
          }),
        ),
      );
    }),
    readProjectConfig(),
  ]);
  if (listed.kind !== "ok") return listed;
  return {
    kind: "ok",
    environments: listed.value.map(({ environment }) => environment),
    rows: deriveRows(listed.value, feedsOf(config.envOverrides)),
  };
}
