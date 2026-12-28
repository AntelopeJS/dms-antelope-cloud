import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import {
  connectProject,
  heldBy,
  postVariables,
  readDialog,
} from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";
import { DEFAULT_PROJECTS } from "../mock-cloud-api";
import type { MockVariable } from "../mock-cloud-variables";

const refusalSchema = z.object({ error: z.string(), message: z.string() });

const OTHER_PROJECT = {
  id: "prj-other",
  slug: "other",
  status: "active",
  region: "eu-central",
  environments: [
    {
      id: "env-other",
      name: "production",
      services: [
        {
          id: "svc-other-web",
          name: "web",
          status: "running",
          primaryHost: null,
          deployment: null,
        },
      ],
    },
  ],
};

async function refusal(
  response: Response,
): Promise<[number, string | undefined]> {
  const { message } = refusalSchema.parse(await response.json());
  return [response.status, englishText(message)];
}

function writes(mock: MockCloud): string[] {
  return mock.requests.filter((request) => !request.startsWith("GET "));
}

function others(
  mock: MockCloud,
  serviceId: string,
  key: string,
): MockVariable[] {
  return mock.variables.filter(
    (variable) => variable.serviceId !== serviceId || variable.key !== key,
  );
}

describe("Variables page Set value", () => {
  const cloud = withMockCloud();

  it("replaces a secret's value on its service and leaves every other variable alone", async () => {
    await connectProject(cloud());
    const before = others(cloud(), "svc-production-web", "STRIPE_SECRET_KEY");

    const saved = await postVariables(
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value",
      { value: "sk_live_replaced" },
    );

    assert.equal(saved.status, 200);
    assert.deepEqual(
      heldBy(cloud(), "svc-production-web", "STRIPE_SECRET_KEY"),
      {
        kind: "manual",
        serviceId: "svc-production-web",
        key: "STRIPE_SECRET_KEY",
        secret: true,
        value: "sk_live_replaced",
      },
    );
    assert.deepEqual(
      others(cloud(), "svc-production-web", "STRIPE_SECRET_KEY"),
      before,
    );
  });

  it("sets a plain value and keeps it plain", async () => {
    await connectProject(cloud());

    const saved = await postVariables(
      "/variables/s.svc-production-web.STRIPE_PUBLISHABLE_KEY/value",
      { value: "pk_live_next" },
    );

    assert.equal(saved.status, 200);
    assert.deepEqual(
      heldBy(cloud(), "svc-production-web", "STRIPE_PUBLISHABLE_KEY"),
      {
        kind: "manual",
        serviceId: "svc-production-web",
        key: "STRIPE_PUBLISHABLE_KEY",
        secret: false,
        value: "pk_live_next",
      },
    );
  });

  it("creates a missing row's variable as a secret on the service chosen in its environment", async () => {
    await connectProject(cloud());

    const saved = await postVariables(
      "/variables/e.env-production.STRIPE_WEBHOOK_SECRET/value",
      { serviceId: "svc-production-worker", value: "whsec_new", secret: true },
    );
    const elsewhere = await postVariables(
      "/variables/e.env-production.STRIPE_WEBHOOK_SECRET/value",
      { serviceId: "svc-preview-web", value: "whsec_elsewhere" },
    );

    assert.equal(saved.status, 200);
    assert.deepEqual(
      heldBy(cloud(), "svc-production-worker", "STRIPE_WEBHOOK_SECRET"),
      {
        kind: "manual",
        serviceId: "svc-production-worker",
        key: "STRIPE_WEBHOOK_SECRET",
        secret: true,
        value: "whsec_new",
      },
    );
    assert.deepEqual(await refusal(elsewhere), [
      404,
      "AntelopeJS Cloud has no such variable on this project any more.",
    ]);
    assert.equal(
      heldBy(cloud(), "svc-preview-web", "STRIPE_WEBHOOK_SECRET"),
      undefined,
    );
  });
});

describe("Variables page Add variable and refusals", () => {
  const cloud = withMockCloud();

  it("adds a plain variable, and refuses a name the service holds already", async () => {
    await connectProject(cloud());
    const before = cloud().variables;

    const added = await postVariables("/variables", {
      serviceId: "svc-preview-web",
      key: "FEATURE_FLAGS",
      value: "beta",
      secret: false,
    });
    const taken = await postVariables("/variables", {
      serviceId: "svc-production-web",
      key: "STRIPE_SECRET_KEY",
      value: "sk_live_clash",
    });

    assert.equal(added.status, 200);
    assert.deepEqual(cloud().variables, [
      ...before,
      {
        kind: "manual",
        serviceId: "svc-preview-web",
        key: "FEATURE_FLAGS",
        secret: false,
        value: "beta",
      },
    ]);
    assert.deepEqual(await refusal(taken), [
      409,
      "This service already holds a variable with this name.",
    ]);
  });

  it("refuses a value for a wired variable in words the dashboard shows, without the value", async () => {
    await connectProject(cloud());

    const response = await postVariables(
      "/variables/s.svc-production-web.MONGODB_URL/value",
      { value: "mongodb://echoed.example.test/acme" },
    );
    const body = await response.text();

    assert.deepEqual(
      [
        response.status,
        englishText(refusalSchema.parse(JSON.parse(body)).message),
      ],
      [422, "AntelopeJS Cloud refused this change to the variable."],
    );
    assert.equal(body.includes("echoed.example.test"), false);
    assert.equal(
      heldBy(cloud(), "svc-production-web", "MONGODB_URL")?.kind,
      "wired",
    );
  });

  it("refuses a ref naming another project's service before any write", async () => {
    await connectProject(cloud());
    cloud().setProjects([...DEFAULT_PROJECTS, OTHER_PROJECT]);

    const set = await postVariables(
      "/variables/s.svc-other-web.API_TOKEN/value",
      {
        value: "token",
      },
    );
    const added = await postVariables("/variables", {
      serviceId: "svc-other-web",
      key: "API_TOKEN",
      value: "token",
    });
    const removed = await postVariables(
      "/variables/s.svc-other-web.API_TOKEN/remove",
    );

    assert.deepEqual(
      [set.status, added.status, removed.status],
      [404, 404, 404],
    );
    assert.deepEqual(
      writes(cloud()).filter((request) => request.includes("/variables")),
      [],
    );
  });

  it("says a variable of another project's service is gone, and reads nothing of that project", async () => {
    await connectProject(cloud());
    cloud().setProjects([...DEFAULT_PROJECTS, OTHER_PROJECT]);

    const dialog = await readDialog(
      "/variables/s.svc-other-web.API_TOKEN/remove-dialog",
    );

    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["This variable is gone", true],
    );
    assert.deepEqual(
      cloud().requests.filter((request) => request.includes("-other")),
      [],
    );
  });

  it("refuses an empty value and a name that is not one", async () => {
    await connectProject(cloud());
    const before = cloud().variables;

    const empty = await postVariables(
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value",
      { value: "" },
    );
    const badName = await postVariables("/variables", {
      serviceId: "svc-preview-web",
      key: "NOT-A-NAME",
      value: "x",
    });

    const text =
      "Give the variable a name of letters, digits and underscores, a service and a value.";
    assert.deepEqual(await refusal(empty), [400, text]);
    assert.deepEqual(await refusal(badName), [400, text]);
    assert.deepEqual(cloud().variables, before);
  });
});

describe("Variables page Remove", () => {
  const cloud = withMockCloud();

  it("removes a variable from its service", async () => {
    await connectProject(cloud());

    const removed = await postVariables(
      "/variables/s.svc-production-worker.MONGODB_URL/remove",
    );

    assert.equal(removed.status, 200);
    assert.equal(
      heldBy(cloud(), "svc-production-worker", "MONGODB_URL"),
      undefined,
    );
    assert.equal(
      heldBy(cloud(), "svc-production-web", "MONGODB_URL")?.kind,
      "wired",
    );
    assert.ok(
      cloud().requests.includes(
        "DELETE /api/cloud/projects/prj-acme-shop/environments/env-production/services/svc-production-worker/variables/MONGODB_URL",
      ),
    );
  });
});
