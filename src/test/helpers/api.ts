import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { createUserInviteToken } from "@antelopejs/interface-dms";
import {
  createSession,
  generateAccessToken,
  generateRefreshToken,
} from "@antelopejs/interface-dms/auth";
import {
  SessionModel,
  UserModel,
} from "@antelopejs/interface-dms/auth/db/models";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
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

/** A JSON body the tests post: the values a dialog's fields send. */
export type PostBody = Record<string, string | boolean | null>;

/** Sends a request to the DMS API of the test run, signed in when a token is given. */
export function callApi(
  path: string,
  token?: string,
  body?: PostBody,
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

/** An access token of the platform owner on another tenant than the default one. */
export async function ownerTokenFor(tenantId: string): Promise<string> {
  await ownerToken();
  const [owner] = await GetModel(UserModel).getOwners();
  const sessionId = await createSession(
    GetModel(SessionModel),
    owner._id,
    "test",
    "127.0.0.1",
  );
  return (await generateAccessToken(tenantId, owner, sessionId)).token;
}

/** Another platform owner than the one the tests sign in as, in the default tenant. */
export interface OtherOwner {
  readonly userId: string;
  readonly token: string;
  /** Signs them out, as the dashboard does. */
  signOut(): Promise<void>;
}

/** Adds a platform owner with a session of their own, for a test that takes either away. */
export async function addOwner(name: string): Promise<OtherOwner> {
  await ownerToken();
  const users = GetModel(UserModel);
  const [userId] = await users.insert({
    name,
    email: `${name}-${Date.now()}@test.local`,
    owner: true,
    isValidated: true,
    authKey: randomUUID(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const user = await users.get(userId);
  if (!user) throw new Error("The new owner was not stored");
  const sessionId = await createSession(
    GetModel(SessionModel),
    userId,
    "test",
    "127.0.0.1",
  );
  const { token } = await generateAccessToken(
    DEFAULT_TENANT_ID,
    user,
    sessionId,
  );
  const refresh = await generateRefreshToken(
    DEFAULT_TENANT_ID,
    user,
    sessionId,
  );
  await GetModel(SessionModel).replaceRefreshToken(sessionId, refresh.token);
  const signOut = async () => {
    const answer = await callApi("/api/auth/logout", token, {
      token: refresh.token,
    });
    if (!answer.ok) throw new Error(`Logout answered ${answer.status}`);
  };
  return { userId, token, signOut };
}

/**
 * An access token of a new member of the default tenant, who holds no role.
 * Creates the platform owner first, since onboarding refuses to once the
 * tenant has a user.
 */
export async function memberToken(): Promise<string> {
  await ownerToken();
  const email = `member-${Date.now()}@test.local`;
  const invite = await createUserInviteToken({
    tenantId: DEFAULT_TENANT_ID,
    email,
    language: "en",
    roleIds: [],
    asTenantOwner: false,
  });
  if (invite.token === undefined) throw new Error("The invite has no token");
  const signup = await callApi("/api/auth/signup", undefined, {
    name: "Test Member",
    email,
    password: OWNER.password,
    lang: "en",
    token: invite.token,
  });
  if (!signup.ok) throw new Error(`Signup answered ${signup.status}`);
  return loginSchema.parse(await signup.json()).access_token;
}
