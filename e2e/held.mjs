import { z } from "zod";
import { mockState } from "./support.mjs";

/** The variables the mock's services hold, as `GET /__mock/variables` answers them. */
export const heldSchema = z.object({
  variables: z.array(
    z.object({
      kind: z.string(),
      serviceId: z.string(),
      key: z.string(),
      value: z.string().optional(),
    }),
  ),
});

/**
 * What the services of the mock hold, by service name: each variable's
 * name, and its value.
 *
 * @param {string} [environmentId] The environment whose services to read, every one's when left out
 * @returns {Promise<Record<"app" | "dashboard", Map<string, string>>>}
 */
export async function heldByService(environmentId = "") {
  const { variables } = heldSchema.parse(await mockState("variables"));
  /** @param {string} name */
  const of = (name) =>
    new Map(
      variables.flatMap(({ serviceId, key, value }) =>
        serviceId.endsWith(`${environmentId}-${name}`)
          ? [[key, value ?? ""]]
          : [],
      ),
    );
  return { app: of("app"), dashboard: of("dashboard") };
}
