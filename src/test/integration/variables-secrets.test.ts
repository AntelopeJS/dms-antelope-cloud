import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { callApi, memberToken } from "../helpers/api";
import { withMockCloud } from "../helpers/connection";
import { capturingOutput } from "../helpers/output";
import {
  connectProject,
  heldBy,
  listRows,
  PAGE_ROUTES,
  patchVariables,
  postVariables,
  readText,
  variablesPath,
} from "../helpers/variables";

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

  it("never sends a secret's value back, nor prints it, even when AntelopeJS Cloud lists it", async () => {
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
      await patchVariables(cloud(), { revealSecrets: true });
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
