import { type APIRequestContext, expect } from "@playwright/test";
import { z } from "zod";
import { OWNER } from "./session";
import { API_ORIGIN, MOCK_CLOUD_ORIGIN } from "./stack";

/** A JSON value, as a request body carries it. */
export type Json = string | number | boolean | null | Json[] | JsonObject;

/** A JSON object, as a request body carries it. */
export interface JsonObject {
  [key: string]: Json;
}

/** Posts an order to the mock cloud's control routes, and expects it taken. */
export async function controlMock(
  request: APIRequestContext,
  name: string,
  data?: JsonObject,
): Promise<void> {
  const answer = await request.post(`${MOCK_CLOUD_ORIGIN}/__mock/${name}`, {
    data,
  });
  expect(answer.ok()).toBe(true);
}

const loginSchema = z.object({ access_token: z.string() });

const stateSchema = z.object({ connected: z.boolean() });

const POLL_MS = 200;
const CONNECT_TIMEOUT_MS = 10_000;

/** Calls a route of one of the module's pages as the owner, through the DMS API. */
export interface ModuleApi {
  get<T>(
    page: string,
    route: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T>;
  post(page: string, route: string, data?: JsonObject): Promise<void>;
}

/** Signs the owner in to the DMS API, for the steps a spec does not test through the dashboard. */
export async function ownerApi(request: APIRequestContext): Promise<ModuleApi> {
  const login = await request.post(`${API_ORIGIN}/api/auth/login`, {
    data: { email: OWNER.email, password: OWNER.password },
  });
  expect(login.ok()).toBe(true);
  const headers = {
    authorization: `Bearer ${loginSchema.parse(await login.json()).access_token}`,
    "x-antelopejs-namespace": "default",
  };
  const url = (page: string, route: string) =>
    `${API_ORIGIN}/dms/pages/modules/antelope-cloud/${page}${route}`;
  return {
    async get(page, route, schema) {
      const answer = await request.get(url(page, route), { headers });
      expect(answer.ok()).toBe(true);
      return schema.parse(await answer.json());
    },
    async post(page, route, data = {}) {
      const answer = await request.post(url(page, route), { headers, data });
      expect(answer.ok(), `POST ${page}${route}`).toBe(true);
    },
  };
}

/**
 * Starts a spec from a known state: the mock cloud as it starts, and the
 * workspace signed out of it, whatever a spec run before left.
 */
export async function startSignedOut(
  request: APIRequestContext,
): Promise<ModuleApi> {
  await controlMock(request, "reset");
  const api = await ownerApi(request);
  await api.post("connection", "/sign-out");
  return api;
}

/** Signs the workspace in to the mock cloud and chooses `projectId`, through the API. */
export async function connectProject(
  api: ModuleApi,
  request: APIRequestContext,
  projectId: string,
): Promise<void> {
  await api.post("connection", "/connect");
  await controlMock(request, "device", { decision: "approve" });
  await expect
    .poll(
      async () =>
        (await api.get("connection", "/state", stateSchema)).connected,
      { intervals: [POLL_MS], timeout: CONNECT_TIMEOUT_MS },
    )
    .toBe(true);
  await api.post("connection", "/project", { projectId });
}
