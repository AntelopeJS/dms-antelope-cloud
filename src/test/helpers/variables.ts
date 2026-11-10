import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import type { MockCloud } from "../mock-cloud";
import type { MockVariable } from "../mock-cloud-variables";
import { callApi, ownerToken } from "./api";
import { postRoute, signIn } from "./connection";

const PAGE_SLUG = "/modules/antelope-cloud/variables";

/** The project of the mock's workspace. */
export const PROJECT_ID = "prj-acme-shop";

/** The path of a route of the Variables page. */
export function variablesPath(route: string): string {
  return pageRoutePath(PAGE_SLUG, route);
}

/** The routes the Variables page's blocks read, besides the row dialogs. */
export const PAGE_ROUTES = [
  "/pagelayout",
  "/status",
  "/hardcoded",
  "/environments",
  "/list",
  "/add-dialog",
] as const;

/** Signs the workspace in on the mock and chooses its project. */
export async function connectProject(mock: MockCloud): Promise<void> {
  await signIn(mock);
  const chosen = await postRoute("/project", { projectId: PROJECT_ID });
  if (!chosen.ok) throw new Error(`Choose project answered ${chosen.status}`);
}

/** Reads a route of the Variables page as the owner, its body as text. */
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

/** Posts to a route of the Variables page as the owner. */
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

/** A row of the Variables table, as the browser receives it. */
export type ListedRow = z.infer<typeof rowSchema>;

const listSchema = z.object({ results: z.array(rowSchema), total: z.number() });

/** The rows the Variables table lists for a query string such as `?search=stripe`. */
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

/** A dialog a route of the Variables page serves. */
export function readDialog(
  route: string,
): Promise<z.infer<typeof dialogSchema>> {
  return readRoute(route, dialogSchema);
}
