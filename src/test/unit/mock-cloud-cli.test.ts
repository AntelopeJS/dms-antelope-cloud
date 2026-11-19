import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

const CLI = join(__dirname, "..", "mock-cloud-cli.js");
const START_TIMEOUT_MS = 10_000;
const POLL_MS = 50;

const requestsSchema = z.object({ requests: z.array(z.string()) });
const listeningSchema = z.object({ port: z.number() });

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = listeningSchema.parse(server.address());
  server.close();
  return port;
}

async function answering(origin: string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const answer = await fetch(`${origin}/__mock/requests`).catch(() => null);
    if (answer?.ok) return;
    await sleep(POLL_MS);
  }
  throw new Error(`The mock cloud CLI did not answer at ${origin}`);
}

async function requests(origin: string): Promise<string[]> {
  const answer = await fetch(`${origin}/__mock/requests`);
  return requestsSchema.parse(await answer.json()).requests;
}

async function control(
  origin: string,
  name: string,
  body = "",
): Promise<number> {
  const answer = await fetch(`${origin}/__mock/${name}`, {
    method: "POST",
    body,
  });
  return answer.status;
}

function exitCodeOf(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => child.once("exit", resolve));
}

describe("the mock cloud CLI the e2e run and the live run start", () => {
  let cli: ChildProcess | undefined;
  let origin = "";

  beforeEach(async () => {
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    cli = spawn(process.execPath, [CLI, "--port", String(port)], {
      stdio: "ignore",
    });
    await answering(origin);
  });

  afterEach(async () => {
    if (cli && cli.exitCode === null) {
      const exited = exitCodeOf(cli);
      cli.kill("SIGKILL");
      await exited;
    }
  });

  it("listens on the port it is given and records what the backend asks it, until a reset", async () => {
    assert.deepEqual(await requests(origin), []);
    const health = await fetch(`${origin}/api/cloud/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await requests(origin), ["GET /api/cloud/health"]);

    assert.equal(await control(origin, "reset"), 204);
    assert.deepEqual(await requests(origin), []);
  });

  it("answers the health route as its control orders, and as at start after a reset", async () => {
    assert.equal(
      await control(origin, "health", '{ "kind": "error", "status": 503 }'),
      204,
    );
    assert.equal((await fetch(`${origin}/api/cloud/health`)).status, 503);

    assert.equal(await control(origin, "reset"), 204);
    assert.equal((await fetch(`${origin}/api/cloud/health`)).status, 200);
  });

  it("stops on SIGTERM, as Playwright's webServer stops it", async () => {
    assert.ok(cli);
    const exited = exitCodeOf(cli);
    cli.kill("SIGTERM");
    assert.equal(await exited, 0);
    await assert.rejects(fetch(`${origin}/__mock/requests`));
  });
});
