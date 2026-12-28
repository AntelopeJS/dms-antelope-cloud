import assert from "node:assert/strict";
import { z } from "zod";
import { signIn, withMockCloud } from "../helpers/connection";
import {
  connectProject,
  type ListedRow,
  listRows,
  PROJECT_ID,
  readBanner,
  readDialog,
  readRoute,
} from "../helpers/variables";

const choicesSchema = z.object({
  fields: z.array(z.object({ id: z.string(), component: z.unknown() })),
});

/** The labels the Service field of the dialog at `route` offers, in order. */
async function serviceChoices(route: string): Promise<string[]> {
  const { fields } = await readRoute(route, choicesSchema);
  const service = fields.find(({ id }) => id === "serviceId");
  const labels = JSON.stringify(service?.component ?? null).matchAll(
    /"label":"([^"]+)"/g,
  );
  return [...labels].map(([, label]) => label);
}

function shown(rows: ListedRow[]): string[][] {
  return rows.map(({ location, key, value, source }) => [
    location,
    key,
    value,
    source,
  ]);
}

describe("Variables page list", () => {
  const cloud = withMockCloud();

  it("lists every environment's variables by state, the worker's hand-set MONGODB_URL overridden", async () => {
    await connectProject(cloud());

    const rows = await listRows();

    assert.deepEqual(shown(rows), [
      [
        "preview · web",
        "STRIPE_SECRET_KEY",
        "Secret · write-only",
        "Provided by you",
      ],
      [
        "production · web",
        "MONGODB_URL",
        "Follows worker · MONGO_URL",
        "From resources",
      ],
      [
        "production · worker",
        "MONGODB_URL",
        "mongodb://10.0.4.12:27017/acme",
        "Overridden",
      ],
      [
        "production · web",
        "STRIPE_PUBLISHABLE_KEY",
        "pk_test_mock_publishable",
        "Provided by you",
      ],
      [
        "production · web",
        "STRIPE_SECRET_KEY",
        "Secret · write-only",
        "Provided by you",
      ],
    ]);
    assert.deepEqual(
      rows.map(({ ref, state, sourceTone }) => [ref, state, sourceTone]),
      [
        ["s.svc-preview-web.STRIPE_SECRET_KEY", "secret", "neutral"],
        ["s.svc-production-web.MONGODB_URL", "wired", "info"],
        ["s.svc-production-worker.MONGODB_URL", "plain", "warning"],
        ["s.svc-production-web.STRIPE_PUBLISHABLE_KEY", "plain", "neutral"],
        ["s.svc-production-web.STRIPE_SECRET_KEY", "secret", "neutral"],
      ],
    );
    assert.equal(rows[2].sourceDetail, "web follows worker · MONGO_URL");
    assert.equal(await readBanner("/status"), null);
  });

  it("narrows the list to an environment and to a search on the name", async () => {
    await connectProject(cloud());

    const production = await listRows("?filter_environmentName=is:production");
    const stripe = await listRows("?search=stripe_s");
    const both = await listRows(
      "?filter_environmentName=is:preview&search=STRIPE",
    );

    assert.deepEqual(
      production.map(({ environmentName }) => environmentName),
      ["production", "production", "production", "production"],
    );
    assert.deepEqual(
      stripe.map(({ ref }) => ref),
      [
        "s.svc-preview-web.STRIPE_SECRET_KEY",
        "s.svc-production-web.STRIPE_SECRET_KEY",
      ],
    );
    assert.deepEqual(
      both.map(({ ref }) => ref),
      ["s.svc-preview-web.STRIPE_SECRET_KEY"],
    );
  });

  it("links each environment's variables from the environments banner", async () => {
    await connectProject(cloud());

    const banner = await readBanner("/environments");

    assert.deepEqual(
      banner?.actions?.map(({ label, to }) => [label, to]),
      [
        ["preview", "/modules/antelope-cloud/variables?environment=preview"],
        [
          "production",
          "/modules/antelope-cloud/variables?environment=production",
        ],
        ["All environments", "/modules/antelope-cloud/variables"],
      ],
    );
  });
});

describe("Variables page dialogs", () => {
  const cloud = withMockCloud();

  it("serves each row the Set value dialog its state calls for", async () => {
    await connectProject(cloud());

    const secret = await readDialog(
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/value-dialog",
    );
    const plain = await readDialog(
      "/variables/s.svc-production-web.STRIPE_PUBLISHABLE_KEY/value-dialog",
    );
    const wired = await readDialog(
      "/variables/s.svc-production-web.MONGODB_URL/value-dialog",
    );

    assert.deepEqual(
      [
        secret.title,
        secret.confirmLabel,
        secret.fields?.map(({ id, type }) => [id, type]),
      ],
      ["Replace STRIPE_SECRET_KEY", "Save secret", [["value", "password"]]],
    );
    assert.equal(secret.fields?.[0].defaultValue, undefined);
    assert.deepEqual(
      [
        plain.confirmLabel,
        plain.fields?.map(({ id, defaultValue }) => [id, defaultValue]),
      ],
      ["Save value", [["value", "pk_test_mock_publishable"]]],
    );
    assert.deepEqual(
      [wired.title, wired.blocked],
      ["MONGODB_URL follows worker · MONGO_URL", true],
    );
  });

  it("words the Remove dialog of a wired row and of a secret", async () => {
    await connectProject(cloud());

    const wired = await readDialog(
      "/variables/s.svc-production-web.MONGODB_URL/remove-dialog",
    );
    const secret = await readDialog(
      "/variables/s.svc-preview-web.STRIPE_SECRET_KEY/remove-dialog",
    );

    assert.deepEqual(
      [wired.title, wired.description],
      [
        "Remove MONGODB_URL from web on production?",
        "AntelopeJS Cloud stops wiring it; the service no longer receives the resource's value.",
      ],
    );
    assert.deepEqual(
      [secret.title, secret.description],
      [
        "Remove STRIPE_SECRET_KEY from web on preview?",
        "The value cannot be recovered.",
      ],
    );
  });

  it("offers every service of the project in the Add variable dialog", async () => {
    await connectProject(cloud());

    const dialog = await readDialog("/add-dialog");

    assert.deepEqual(
      dialog.fields?.map(({ id }) => id),
      ["serviceId", "key", "value", "secret"],
    );
    assert.equal(dialog.fields?.[3].defaultValue, true);
  });

  it("offers only the services of the environment the page shows in the Add variable dialog", async () => {
    await connectProject(cloud());

    const everywhere = await serviceChoices("/add-dialog?environment=");
    const preview = await serviceChoices("/add-dialog?environment=preview");

    assert.ok(
      everywhere.some((label) => label.startsWith("production · ")),
      everywhere.join(),
    );
    assert.ok(preview.length > 0);
    assert.deepEqual(
      preview.filter((label) => !label.startsWith("preview · ")),
      [],
    );
  });
});

describe("Variables page Add and Remove dialogs", () => {
  const cloud = withMockCloud();

  const reads: { route: string; title: string; environmentId: string }[] = [
    {
      route: "/add-dialog",
      title: "Add a variable",
      environmentId: "env-preview",
    },
    {
      route: "/add-dialog?environment=production",
      title: "Add a variable",
      environmentId: "env-production",
    },
    {
      route: "/variables/s.svc-production-web.MONGODB_URL/remove-dialog",
      title: "Remove MONGODB_URL from web on production?",
      environmentId: "env-production",
    },
  ];

  for (const { route, title, environmentId } of reads) {
    it(`opens ${route} on the project and the variables of ${environmentId} alone`, async () => {
      await connectProject(cloud());
      const before = cloud().requests.length;

      const dialog = await readDialog(route);

      assert.equal(dialog.title, title);
      assert.deepEqual(cloud().requests.slice(before), [
        `GET /api/cloud/projects/${PROJECT_ID}`,
        `GET /api/cloud/projects/${PROJECT_ID}/environments/${environmentId}/variables`,
      ]);
    });
  }

  it("opens the Remove dialog of a Production row while preview's variables do not answer", async () => {
    await connectProject(cloud());
    cloud().failRequests({
      when: (request) => request.endsWith("/env-preview/variables"),
      status: 503,
      code: "unavailable",
    });

    const dialog = await readDialog(
      "/variables/s.svc-production-web.STRIPE_SECRET_KEY/remove-dialog",
    );

    assert.equal(
      dialog.title,
      "Remove STRIPE_SECRET_KEY from web on production?",
    );
    assert.notEqual(dialog.blocked, true);
  });

  it("says a project without any environment runs no service in the Add variable dialog", async () => {
    await connectProject(cloud());
    cloud().setEnvironments(PROJECT_ID, []);

    const dialog = await readDialog("/add-dialog");

    assert.deepEqual(
      [dialog.title, dialog.blocked],
      ["This project runs no service yet", true],
    );
  });
});

describe("Variables page without the project", () => {
  const cloud = withMockCloud();

  const cases: {
    state: string;
    reach: () => Promise<void>;
    title: string;
    blocked: string;
  }[] = [
    {
      state: "not connected",
      reach: () => Promise.resolve(),
      title: "Not connected to AntelopeJS Cloud",
      blocked: "Connect this DMS on the Connection page first.",
    },
    {
      state: "signed in without a project",
      reach: () => signIn(cloud()),
      title: "Choose the project this DMS publishes",
      blocked:
        "Choose the project this DMS publishes on the Connection page first.",
    },
    {
      state: "signed in with a revoked token",
      reach: async () => {
        await connectProject(cloud());
        cloud().revokeTokens();
      },
      title: "Your AntelopeJS Cloud sign-in was revoked",
      blocked: "Sign in again on the Connection page.",
    },
    {
      state: "signed in with a token refused on the variables",
      reach: async () => {
        await connectProject(cloud());
        cloud().failRequests({
          when: (request) => request.endsWith("/variables"),
          status: 403,
          code: "forbidden",
        });
      },
      title: "AntelopeJS Cloud does not allow this token here",
      blocked: "Its access does not cover the variables of this project.",
    },
    {
      state: "connected while the cloud is down",
      reach: async () => {
        await connectProject(cloud());
        await cloud().close();
      },
      title: "AntelopeJS Cloud did not answer",
      blocked: "Try again in a moment.",
    },
  ];

  for (const { state, reach, title, blocked } of cases) {
    it(`lists nothing ${state}, and the status banner and the dialogs say why`, async () => {
      await reach();

      const banner = await readBanner("/status");
      const rows = await listRows();
      const add = await readDialog("/add-dialog");
      const remove = await readDialog(
        "/variables/s.svc-production-web.STRIPE_SECRET_KEY/remove-dialog",
      );

      assert.deepEqual([banner?.title, rows], [title, []]);
      assert.deepEqual(
        [add, remove].map((dialog) => [dialog.blocked, dialog.description]),
        [
          [true, blocked],
          [true, blocked],
        ],
      );
    });
  }

  it("links the Connection page from the not-connected banner", async () => {
    const banner = await readBanner("/status");

    assert.deepEqual(banner?.actions, [
      { label: "Open Connection", to: "/modules/antelope-cloud/connection" },
    ]);
  });
});
