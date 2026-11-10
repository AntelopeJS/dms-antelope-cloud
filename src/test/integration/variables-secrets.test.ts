import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { format } from "node:util";
import { z } from "zod";
import { callApi, memberToken } from "../helpers/api";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  heldBy,
  listRows,
  PAGE_ROUTES,
  postVariables,
  readText,
  variablesPath,
} from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const CONSOLE_METHODS = [
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "trace",
] as const;

/** Runs `run` and gives what it answered and every line the process printed meanwhile. */
async function capturingOutput<T>(
  run: () => Promise<T>,
): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  const printers = CONSOLE_METHODS.map((method) => ({
    method,
    printer: console[method],
  }));
  const decoder = new TextDecoder();
  const record = (chunk: Uint8Array | string): boolean => {
    lines.push(chunk instanceof Uint8Array ? decoder.decode(chunk) : chunk);
    return true;
  };
  process.stdout.write = record;
  process.stderr.write = record;
  for (const method of CONSOLE_METHODS) {
    console[method] = (...data: unknown[]) => void lines.push(format(...data));
  }
  try {
    return { result: await run(), lines };
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    for (const { method, printer } of printers) console[method] = printer;
  }
}

async function revealSecretsInLists(mock: MockCloud): Promise<void> {
  const state = await fetch(`${mock.origin}/__mock/variables`);
  const revealed = await fetch(`${mock.origin}/__mock/variables`, {
    method: "POST",
    body: JSON.stringify({
      ...z.record(z.unknown()).parse(await state.json()),
      revealSecrets: true,
    }),
  });
  if (!revealed.ok) throw new Error("The mock did not reveal its secrets");
}

/** Every answer the owner's browser can read from the page, every row's dialogs included. */
async function pageAnswers(): Promise<string[]> {
  const rows = await listRows();
  const routes = [
    ...PAGE_ROUTES,
    "/list?filter_environmentName=is:production",
    "/list?search=STRIPE",
    ...rows.flatMap(({ ref }) => [
      `/variables/${ref}/value-dialog`,
      `/variables/${ref}/remove-dialog`,
    ]),
  ];
  return Promise.all(routes.map(readText));
}

describe("Variables page secrets", () => {
  const cloud = withMockCloud();

  it("never sends a secret's value back, nor prints it, even when Antelope Cloud lists it", async () => {
    const secret = `sk_live_${randomUUID()}`;

    const { result: answers, lines } = await capturingOutput(async () => {
      await connectProject(cloud());
      const writes = [
        await postVariables(
          "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value",
          { value: secret },
        ),
        await postVariables("/variables", {
          serviceId: "svc-preview-web",
          key: "WEBHOOK_SECRET",
          value: secret,
        }),
        await postVariables(
          "/variables/s.svc-production-web.MONGODB_URL/value",
          { value: secret },
        ),
        await postVariables("/variables", {
          serviceId: "svc-preview-web",
          key: "WEBHOOK_SECRET",
          value: secret,
        }),
      ];
      await revealSecretsInLists(cloud());
      return [
        ...(await Promise.all(writes.map((response) => response.text()))),
        ...(await pageAnswers()),
      ];
    });

    assert.deepEqual(
      [
        heldBy(cloud(), "svc-production-web", "STRIPE_SECRET_KEY"),
        heldBy(cloud(), "svc-preview-web", "WEBHOOK_SECRET"),
      ].map((variable) => variable?.kind === "manual" && variable.value),
      [secret, secret],
    );
    assert.ok(answers.some((answer) => answer.includes("WEBHOOK_SECRET")));
    assert.deepEqual(
      answers.filter((answer) => answer.includes(secret)),
      [],
    );
    assert.deepEqual(
      lines.filter((line) => line.includes(secret)),
      [],
    );
  });

  it("refuses an anonymous caller and a member on every route, and asks nothing of the cloud", async () => {
    await connectProject(cloud());
    const before = cloud().requests.length;
    const member = await memberToken();
    const reads = [
      ...PAGE_ROUTES.filter((route) => route !== "/pagelayout"),
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value-dialog",
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/remove-dialog",
    ];
    const posts = [
      "/variables",
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value",
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/remove",
    ];
    const statuses: [string, number, number][] = [];
    for (const route of reads) {
      const path = variablesPath(route);
      statuses.push([
        route,
        (await callApi(path)).status,
        (await callApi(path, member)).status,
      ]);
    }
    for (const route of posts) {
      const path = variablesPath(route);
      const body = { value: "sk_live_member" };
      statuses.push([
        `POST ${route}`,
        (await callApi(path, undefined, body)).status,
        (await callApi(path, member, body)).status,
      ]);
    }

    assert.deepEqual(
      statuses.filter(
        ([, anonymous, asMember]) => anonymous !== 401 || asMember !== 403,
      ),
      [],
    );
    assert.equal(cloud().requests.length, before);
  });
});
