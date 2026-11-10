import { z } from "zod";
import { API_ORIGIN, SETUP_TOKEN } from "../stack";

const OWNER = {
  firstName: "Test",
  lastName: "Owner",
  email: "owner@test.local",
  password: "TestPassw0rd!",
};

const loginSchema = z.object({ access_token: z.string() });

let ownerSession: Promise<string> | undefined;

/** Sends a request to the DMS API of the test run, signed in when a token is given. */
export function callApi(
  path: string,
  token?: string,
  body?: Record<string, string>,
): Promise<Response> {
  const headers = new Headers({ "x-antelopejs-namespace": "default" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (body) headers.set("content-type", "application/json");
  return fetch(new URL(path, API_ORIGIN), {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Reads a JSON route of the DMS API and parses its answer. */
export async function readJson<T>(
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  token?: string,
): Promise<T> {
  const response = await callApi(path, token);
  if (!response.ok) {
    throw new Error(`GET ${path} answered ${response.status}`);
  }
  return schema.parse(await response.json());
}

async function signInOwner(): Promise<string> {
  const registration = await callApi("/api/onboarding/register", undefined, {
    ...OWNER,
    setupToken: SETUP_TOKEN,
  });
  if (!registration.ok) {
    throw new Error(`Onboarding answered ${registration.status}`);
  }
  const login = await callApi("/api/auth/login", undefined, {
    email: OWNER.email,
    password: OWNER.password,
  });
  if (!login.ok) throw new Error(`Login answered ${login.status}`);
  return loginSchema.parse(await login.json()).access_token;
}

/** An access token of the platform owner, who is created on the first call. */
export function ownerToken(): Promise<string> {
  ownerSession ??= signInOwner();
  return ownerSession;
}
