import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import type { MockCloud } from "../mock-cloud";
import type { MockVariable, VariablesState } from "../mock-cloud-variables";
import { callApi, ownerToken } from "./api";

const PAGE_SLUG = "/modules/antelope-cloud/variables";

export const PROJECT_ID = "prj-acme-shop";

export function variablesPath(route: string): string {
  return pageRoutePath(PAGE_SLUG, route);
}

export const PAGE_ROUTES = [
  "/pagelayout",
  "/status",
  "/hardcoded",
  "/environments",
  "/list",
  "/add-dialog",
] as const;

/**
 * Changes how the mock holds and answers its variables: the fields `patch`
 * names, the rest as it is.
 */
export async function patchVariables(
  mock: MockCloud,
  patch: Partial<Pick<VariablesState, "revealSecrets" | "refusedKey">>,
): Promise<void> {
  const state = await fetch(`${mock.origin}/__mock/variables`);
  const patched = await fetch(`${mock.origin}/__mock/variables`, {
    method: "POST",
    body: JSON.stringify({
      ...z.record(z.unknown()).parse(await state.json()),
      ...patch,
    }),
  });
  if (!patched.ok) throw new Error("The mock did not take its variables");
}

export async function readText(route: string): Promise<string> {
  const response = await callApi(variablesPath(route), await ownerToken());
  if (!response.ok) throw new Error(`GET ${route} answered ${response.status}`);
  return response.text();
}

/** Reads a route of the Variables page as the owner and parses its answer, `null` when it sends none. */
export async function readRoute<T>(
  route: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const body = await readText(route);
  return schema.parse(body === "" ? null : JSON.parse(body));
}

export async function postVariables(
  route: string,
  body: Record<string, string | boolean> = {},
): Promise<Response> {
  return callApi(variablesPath(route), await ownerToken(), body);
}

const rowSchema = z.object({
  ref: z.string(),
  state: z.string(),
  environmentName: z.string(),
  key: z.string(),
  location: z.string(),
  value: z.string(),
  valueTone: z.string().optional(),
  source: z.string(),
  sourceTone: z.string(),
  sourceDetail: z.string().optional(),
  feeds: z.string(),
});

export type ListedRow = z.infer<typeof rowSchema>;

const listSchema = z.object({ results: z.array(rowSchema), total: z.number() });

export async function listRows(query = ""): Promise<ListedRow[]> {
  const { results, total } = await readRoute(`/list${query}`, listSchema);
  if (total !== results.length) throw new Error("The list miscounts its rows");
  return results;
}

/** The variable a service of the mock holds, `undefined` when it holds none. */
export function heldBy(
  mock: MockCloud,
  serviceId: string,
  key: string,
): MockVariable | undefined {
  return mock.variables.find(
    (variable) => variable.serviceId === serviceId && variable.key === key,
  );
}

const bannerSchema = z
  .object({
    tone: z.string(),
    title: z.string(),
    description: z.string().optional(),
    actions: z
      .array(z.object({ label: z.string(), to: z.string().optional() }))
      .optional(),
  })
  .nullable();

/** A fetched banner of the Variables page, `null` for none. */
export function readBanner(
  route: string,
): Promise<z.infer<typeof bannerSchema>> {
  return readRoute(route, bannerSchema);
}

const dialogSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  blocked: z.boolean().optional(),
  confirmLabel: z.string().optional(),
  fields: z
    .array(
      z.object({
        id: z.string(),
        type: z.string(),
        defaultValue: z.unknown().optional(),
      }),
    )
    .optional(),
});

export function readDialog(
  route: string,
): Promise<z.infer<typeof dialogSchema>> {
  return readRoute(route, dialogSchema);
}

/**
 * Every text answer of the Variables page, `extraRoutes`, and each row's value
 * and remove dialogs.
 */
export async function pageAnswers(
  extraRoutes: readonly string[] = [],
): Promise<string[]> {
  const rows = await listRows();
  const routes = [
    ...PAGE_ROUTES,
    ...extraRoutes,
    ...rows.flatMap(({ ref }) => [
      `/variables/${ref}/value-dialog`,
      `/variables/${ref}/remove-dialog`,
    ]),
  ];
  return Promise.all(routes.map(readText));
}
