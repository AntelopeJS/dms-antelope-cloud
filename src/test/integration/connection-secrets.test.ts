import assert from "node:assert/strict";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import { z } from "zod";
import { deriveSealingKey, open } from "../../connection/seal";
import {
  callApi,
  memberToken,
  ownerToken,
  ownerTokenFor,
} from "../helpers/api";
import {
  connectionPath,
  LAYOUT_PATH,
  postRoute,
  READ_ROUTES,
  readState,
  signIn,
  withMockCloud,
  WRITE_ROUTES,
} from "../helpers/connection";
import {
  moduleDocuments,
  storedDocuments,
  onlyOnMongo,
} from "../helpers/mongo";
import { TEST_SECRET_KEY } from "../stack";

const OTHER_TENANT = "antelope-cloud-other-workspace";

const stateSchema = z.object({ connected: z.boolean() });

const storedStateSchema = z.object({ _id: z.string(), state: z.string() });

const sealedSchema = z.object({
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
});

/** Everything the owner's browser can read from the page: its layout and every route its blocks read. */
async function pageAnswers(): Promise<string[]> {
  const token = await ownerToken();
  const paths = [LAYOUT_PATH, ...READ_ROUTES.map(connectionPath)];
  return Promise.all(
    paths.map(async (path) => {
      const response = await callApi(path, token);
      assert.equal(response.status, 200, `GET ${path}`);
      return response.text();
    }),
  );
}

function leaked(answers: string[], secrets: readonly string[]): string[] {
  return secrets.filter((secret) =>
    answers.some((answer) => answer.includes(secret)),
  );
}

describe("Connection page secrets", () => {
  onlyOnMongo();
  const cloud = withMockCloud();

  it("sends neither the device code nor the token to the browser", async () => {
    await postRoute("/connect");
    const whilePending = await pageAnswers();
    await signIn(cloud());
    await postRoute("/project", { projectId: "prj-acme-shop" });
    const whileConnected = await pageAnswers();

    assert.equal(cloud().deviceCodes.length, 2);
    assert.equal(cloud().tokens.length, 1);
    assert.deepEqual(
      leaked(
        [...whilePending, ...whileConnected],
        [...cloud().deviceCodes, ...cloud().tokens],
      ),
      [],
    );
    assert.ok(whileConnected.some((answer) => answer.includes("acme-shop")));
  });

  it("stores the token sealed for its tenant, and nothing in plaintext", async () => {
    await signIn(cloud());
    const [token] = cloud().tokens;

    const documents = await storedDocuments();
    const [stored] = await moduleDocuments();
    const sealed = sealedSchema.parse(stored.token);
    const key = deriveSealingKey(TEST_SECRET_KEY);

    assert.deepEqual(
      leaked(
        documents.map((document) => JSON.stringify(document)),
        [...cloud().deviceCodes, token],
      ),
      [],
    );
    assert.equal(open(key, DEFAULT_TENANT_ID, sealed), token);
    assert.throws(() => open(key, "another-tenant", sealed));
  });

  it("keeps each tenant's connection apart", async () => {
    await signIn(cloud());
    const other = await ownerTokenFor(OTHER_TENANT);
    const stateOf = async (token: string) =>
      stateSchema.parse(
        await (await callApi(connectionPath("/state"), token)).json(),
      );

    const otherBefore = await stateOf(other);
    const otherConnect = await callApi(connectionPath("/connect"), other, {});
    const documents = await moduleDocuments();
    await callApi(connectionPath("/sign-out"), other, {});

    assert.deepEqual(otherBefore, { connected: false });
    assert.equal(otherConnect.status, 200);
    assert.deepEqual(
      documents
        .map((document) => storedStateSchema.parse(document))
        .map(({ _id, state }) => [_id, state])
        .sort(([left], [right]) => left.localeCompare(right)),
      [
        [OTHER_TENANT, "pending"],
        [DEFAULT_TENANT_ID, "connected"],
      ],
    );
    assert.deepEqual(await readState(), { connected: true });
  });

  it("deletes the stored document on sign-out", async () => {
    await signIn(cloud());

    await postRoute("/sign-out");

    assert.deepEqual(await moduleDocuments(), []);
    assert.deepEqual(await readState(), { connected: false });
  });

  it("refuses an anonymous caller and a member on every route, and asks nothing of the cloud", async () => {
    const member = await memberToken();
    const statuses: [string, number, number][] = [];
    for (const route of READ_ROUTES) {
      const path = connectionPath(route);
      statuses.push([
        `GET ${route}`,
        (await callApi(path)).status,
        (await callApi(path, member)).status,
      ]);
    }
    for (const route of WRITE_ROUTES) {
      const path = connectionPath(route);
      statuses.push([
        `POST ${route}`,
        (await callApi(path, undefined, {})).status,
        (await callApi(path, member, {})).status,
      ]);
    }

    assert.deepEqual(
      statuses.filter(
        ([, anonymous, asMember]) => anonymous !== 401 || asMember !== 403,
      ),
      [],
    );
    assert.equal(statuses.length, READ_ROUTES.length + WRITE_ROUTES.length);
    assert.deepEqual(cloud().requests, []);
    assert.deepEqual(await readState(), { connected: false });
  });
});
