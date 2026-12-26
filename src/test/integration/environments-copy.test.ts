import assert from "node:assert/strict";
import { z } from "zod";
import { connectProject, withMockCloud } from "../helpers/connection";
import { englishText } from "../helpers/locale";
import { postTo } from "../helpers/pages";
import { packageModule, withProjectModules } from "../helpers/project";
import { newGitHubRepository } from "../helpers/repository";
import { heldBy } from "../helpers/variables";
import type { MockCloud } from "../mock-cloud";

const PROJECT = "prj-acme-shop";
const SOURCE = "env-production";
const APP = `svc-${SOURCE}-web`;
const WORKER = `svc-${SOURCE}-worker`;
const DASHBOARD = `svc-${SOURCE}-dashboard`;
const GENERATED = /^[0-9a-f]{64}$/;
const CREATE = "POST /api/cloud/projects/prj-acme-shop/environments";

/** The secrets the project owns, by service and name, as Production holds them. */
const OWNED: readonly (readonly [string, string, string])[] = [
  [APP, "JWT_SECRET", "production-jwt"],
  [WORKER, "JWT_SECRET", "production-jwt"],
  [APP, "AUTH_SECRET", "production-auth"],
  [APP, "BOOTSTRAP", "production-bootstrap"],
  [DASHBOARD, "DMS_BOOTSTRAP_SECRET", "production-bootstrap"],
  [APP, "RENDER", "production-render"],
  [DASHBOARD, "DMS_HTML_RENDER_SECRET", "production-render"],
  [DASHBOARD, "DMS_SESSION_SECRET", "production-session"],
  [APP, "DMS_SETUP_TOKEN", "production-setup-token"],
];

/** What the copy keeps: a credential of another service, and plain texts. */
const KEPT: readonly (readonly [string, string, string, boolean])[] = [
  [APP, "SMTP_PASSWORD", "smtp-password", true],
  [APP, "STRIPE_SECRET_KEY", "sk_test_mock_production", true],
  [APP, "PUBLIC_BASE_URL", "https://acme.example.test", false],
];

const refusalSchema = z.object({ error: z.string(), message: z.string() });

/** The value the copy `name` holds of a variable of Production's service. */
function copied(
  cloud: MockCloud,
  name: string,
  serviceId: string,
  key: string,
): string | undefined {
  const service = serviceId.replace(`svc-${SOURCE}-`, "");
  const environment = cloud
    .environmentsOf(PROJECT)
    .find((one) => one.name === name);
  const id = environment?.services.find((one) => one.name === service)?.id;
  const held = heldBy(cloud, id ?? "", key);
  return held?.kind === "manual" ? held.value : undefined;
}

function isListed(cloud: MockCloud, name: string): boolean {
  return cloud.environmentsOf(PROJECT).some((one) => one.name === name);
}

function assertOwnSecrets(cloud: MockCloud, name: string): void {
  const value = (service: string, key: string) =>
    copied(cloud, name, service, key);
  for (const [service, key] of OWNED) {
    assert.match(value(service, key) ?? "", GENERATED, `${service} ${key}`);
  }
  assert.equal(value(APP, "JWT_SECRET"), value(WORKER, "JWT_SECRET"));
  assert.equal(
    value(APP, "BOOTSTRAP"),
    value(DASHBOARD, "DMS_BOOTSTRAP_SECRET"),
  );
  assert.equal(
    value(APP, "RENDER"),
    value(DASHBOARD, "DMS_HTML_RENDER_SECRET"),
  );
  const distinct = new Set(OWNED.map(([service, key]) => value(service, key)));
  assert.equal(distinct.size, 6);
  for (const [service, key, kept] of KEPT) {
    assert.equal(value(service, key), kept, `${service} ${key}`);
  }
  for (const [service, key, before] of OWNED) {
    const held = heldBy(cloud, service, key);
    assert.equal(held?.kind === "manual" && held.value, before);
  }
}

describe("The secrets of an environment copied from another", () => {
  const cloud = withMockCloud();
  withProjectModules(
    {
      dms: packageModule("@antelopejs/dms"),
      auth: packageModule("@antelopejs/auth-jwt"),
      mail: packageModule("@antelopejs/smtp"),
    },
    {
      JWT_SECRET: "modules.dms.config.auth.jwtSecret",
      AUTH_SECRET: "modules.auth.config.secret",
      BOOTSTRAP: "modules.dms.config.frontend.bootstrapSecret",
      RENDER: "modules.dms.config.htmlRender.serviceSecret",
      SMTP_PASSWORD: "modules.mail.config.password",
    },
  );

  beforeEach(async () => {
    await newGitHubRepository();
    await connectProject(cloud());
    cloud().setEnvironments(PROJECT, [
      {
        id: SOURCE,
        name: "production",
        branch: "env/production",
        services: ["web", "worker", "dashboard"],
      },
    ]);
    const variables = [
      ...OWNED.map(([serviceId, key, value]) => ({
        kind: "manual",
        serviceId,
        key,
        value,
        secret: true,
      })),
      ...KEPT.map(([serviceId, key, value, secret]) => ({
        kind: "manual",
        serviceId,
        key,
        value,
        secret,
      })),
      {
        kind: "wired",
        serviceId: WORKER,
        key: "AUTH_SECRET",
        publisher: APP,
        publishedKey: "AUTH_SECRET",
      },
    ];
    const set = await fetch(`${cloud().origin}/__mock/variables`, {
      method: "POST",
      body: JSON.stringify({ variables, published: [] }),
    });
    assert.ok(set.ok);
  });

  function create(cloneFrom: string | null = SOURCE): Promise<Response> {
    return postTo("environments", "/create", { name: "qa", cloneFrom });
  }

  it("generates them for an environment created on the Environments page, and keeps the rest", async () => {
    const created = await create();

    assert.equal(created.status, 200);
    assertOwnSecrets(cloud(), "qa");
  });

  it("generates them for a stage the first-run setup adds to a linked project", async () => {
    await postTo("setup", "/plan/existing-project", { projectId: PROJECT });
    await postTo("setup", "/plan/stages", { preview: false, staging: true });

    const applied = await postTo("setup", "/apply");

    assert.equal(applied.status, 200, await applied.clone().text());
    assertOwnSecrets(cloud(), "staging");
  });

  it("leaves no environment behind when one of them is refused", async () => {
    cloud().failRequests({
      when: (request) =>
        request.startsWith("PUT ") && request.endsWith("/DMS_SESSION_SECRET"),
      status: 503,
      code: null,
    });

    const refused = await create();

    assert.equal(refused.status, 502);
    assert.equal(isListed(cloud(), "qa"), false);
  });

  it("says to delete the environment when it can neither finish it nor delete it", async () => {
    cloud().failRequests({
      when: (request) =>
        request.startsWith("PUT ") || request.endsWith("/deletion"),
      status: 503,
      code: null,
    });

    const refused = await create();
    const { error, message } = refusalSchema.parse(await refused.json());

    assert.equal(refused.status, 409);
    assert.equal(error, "environment_copy_unfinished");
    assert.match(englishText(message) ?? "", /delete it/i);
  });

  it("says so too when the answer of the copy is lost, and not for an empty environment", async () => {
    cloud().failRequests({
      when: (request) => request === CREATE,
      status: 504,
      code: null,
    });

    const copy = await create();
    const empty = await create(null);

    assert.deepEqual(
      [
        refusalSchema.parse(await copy.json()).error,
        refusalSchema.parse(await empty.json()).error,
      ],
      ["environment_copy_unfinished", "cloud_unreachable"],
    );
  });
});
