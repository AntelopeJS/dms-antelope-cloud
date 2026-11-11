import { pageRoutePath } from "@antelopejs/interface-dms/page";
import type { z } from "zod";
import { callApi, ownerToken, type PostBody } from "./api";

/** A page of the module that the tests call the routes of. */
export type ModulePage = "connection" | "environments" | "overview" | "setup";

/** The path of a route of one of the module's pages. */
export function routePath(page: ModulePage, route: string): string {
  return pageRoutePath(`/modules/antelope-cloud/${page}`, route);
}

/**
 * Reads a route of a page as the owner and parses its answer, `null` when it
 * sends none.
 */
export async function readRoute<T>(
  page: ModulePage,
  route: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const response = await callApi(routePath(page, route), await ownerToken());
  if (!response.ok) {
    throw new Error(`GET ${page}${route} answered ${response.status}`);
  }
  const body = await response.text();
  return schema.parse(body === "" ? null : JSON.parse(body));
}

/** Posts to a route of a page as the owner, with `body` or `{}`. */
export async function postTo(
  page: ModulePage,
  route: string,
  body: PostBody = {},
): Promise<Response> {
  return callApi(routePath(page, route), await ownerToken(), body);
}
