import assert from "node:assert/strict";
import { mock as spies } from "node:test";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import { callApi, memberToken, ownerToken, readJson } from "../helpers/api";
import { type MockCloud, startMockCloud } from "../mock-cloud";
import { MOCK_CLOUD_PORT } from "../stack";

const STATUS_PATH = pageRoutePath(
  "/modules/antelope-cloud/connection",
  "/api-status",
);
const MOCK_HOST = `127.0.0.1:${MOCK_CLOUD_PORT}`;
const REVISION = "4be81a2c9d0e";

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      tone: z.string().optional(),
      detail: z.string().optional(),
    }),
  ),
});

async function readStatus(): Promise<z.infer<typeof itemsSchema>["items"]> {
  const { items } = await readJson(
    STATUS_PATH,
    itemsSchema,
    await ownerToken(),
  );
  return items;
}

describe("Connection page status", () => {
  let mock: MockCloud;

  beforeEach(async () => {
    mock = await startMockCloud({ port: MOCK_CLOUD_PORT });
  });

  afterEach(() => {
    spies.restoreAll();
    return mock.close();
  });

  it("reports the API online with its revision after one health call", async () => {
    mock.setHealth({ kind: "ok", revision: REVISION });

    const items = await readStatus();

    assert.deepEqual(items, [
      { label: "API host", value: MOCK_HOST },
      { label: "Status", value: "Online", tone: "success" },
      { label: "Revision", value: REVISION },
    ]);
    assert.deepEqual(mock.requests, ["GET /api/cloud/health"]);
  });

  it("leaves the revision out when the API does not know it", async () => {
    mock.setHealth({ kind: "ok", revision: null });

    const items = await readStatus();

    assert.deepEqual(
      items.map(({ label }) => label),
      ["API host", "Status"],
    );
  });

  it("reports the API unreachable when its health route fails", async () => {
    mock.setHealth({ kind: "error", status: 503 });

    const items = await readStatus();

    assert.deepEqual(items[1], {
      label: "Status",
      value: "Unreachable",
      tone: "error",
      detail: "HTTP 503",
    });
  });

  it("reports the API unreachable when nothing listens", async () => {
    await mock.close();

    const items = await readStatus();

    assert.deepEqual(items[1], {
      label: "Status",
      value: "Unreachable",
      tone: "error",
      detail: "Could not connect",
    });
  });

  it("reports the API unreachable when its health route answers something else", async () => {
    const answers = [];
    for (const body of [
      '{"status":"degraded","revision":null}',
      "<html>maintenance</html>",
    ]) {
      mock.setHealth({ kind: "body", body });
      answers.push((await readStatus())[1]);
    }

    assert.deepEqual(answers, [
      {
        label: "Status",
        value: "Unreachable",
        tone: "error",
        detail: "Not an AntelopeJS Cloud health answer",
      },
      {
        label: "Status",
        value: "Unreachable",
        tone: "error",
        detail: "Not an AntelopeJS Cloud health answer",
      },
    ]);
  });

  it("reports the API unreachable when it never answers", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    spies.method(AbortSignal, "timeout", (ms: number) => timeout(ms / 10));
    mock.setHealth({ kind: "silent" });

    const items = await readStatus();

    assert.deepEqual(items[1], {
      label: "Status",
      value: "Unreachable",
      tone: "error",
      detail: "No answer within 3 s",
    });
  });

  it("answers neither an anonymous caller nor a member, and asks nothing of the API", async () => {
    const statuses = [
      (await callApi(STATUS_PATH)).status,
      (await callApi(STATUS_PATH, await memberToken())).status,
    ];

    assert.deepEqual(statuses, [401, 403]);
    assert.deepEqual(mock.requests, []);
  });
});
