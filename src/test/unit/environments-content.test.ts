import assert from "node:assert/strict";
import {
  environmentRows,
  environmentsBanner,
  newEnvironmentDialog,
  promoteDialog,
} from "../../environments/content";
import {
  deployed,
  environment,
  pullRequestPreview,
} from "../helpers/environments";

const STAGING_COMMIT = "5e1f0c2d3b4a59687766554433221100ffeeddcc";

const PIPELINE = [
  environment("production", {
    isProtected: true,
    url: "https://acme-shop.example.test",
    serving: deployed(2),
    target: deployed(2),
  }),
  environment("qa", { branch: null, state: "waiting" }),
  environment("staging", {
    serving: deployed(5, STAGING_COMMIT),
    target: { ...deployed(6), status: "failed" },
  }),
  environment("preview", { serving: deployed(4, null) }),
  pullRequestPreview(12, "env-preview"),
];

const ok = { kind: "ok", value: PIPELINE } as const;
const NO_DASHBOARDS = { addresses: new Map(), hasDockerfile: false };

describe("Environments page content", () => {
  it("lists the stages in order, then the other environments, without pull-request previews", () => {
    const rows = environmentRows(PIPELINE, NO_DASHBOARDS);

    assert.deepEqual(
      rows.map(({ order, label, branch, promotesTo }) => [
        order,
        label,
        branch,
        promotesTo,
      ]),
      [
        ["01", "Preview", "env/preview", "Staging"],
        ["02", "Staging", "env/staging", "Production"],
        ["03", "Production", "env/production", null],
        ["", "Qa", "No branch", null],
      ],
    );
  });

  it("shows what each environment serves, and a failed build beside the version that kept the traffic", () => {
    const [, staging, , qa] = environmentRows(PIPELINE, NO_DASHBOARDS);

    assert.deepEqual(
      [staging.serving, staging.state, staging.stateTone, staging.stateDetail],
      [
        "#5 · 5e1f0c2",
        "Live",
        "success",
        { text: "#6 failed · #5 keeps the traffic", tone: "error" },
      ],
    );
    assert.deepEqual(
      [qa.serving, qa.servingSince, qa.state, qa.stateDetail],
      [null, null, "Waiting", null],
    );
  });

  it("words the promotion of Staging to Production with the version and commit it moves", () => {
    const dialog = promoteDialog(ok, "env-staging");

    assert.deepEqual(
      [dialog.title, dialog.confirmLabel, dialog.blocked],
      ["Promote #5 to Production?", "Promote to Production", undefined],
    );
    assert.match(dialog.description ?? "", /#5 · 5e1f0c2/);
    assert.match(
      dialog.description ?? "",
      /keeps the traffic until the new one passes its health check/,
    );
  });

  for (const [from, title] of [
    ["env-production", "Production is the last stage"],
    ["env-preview", "Nothing to promote"],
    ["env-gone", "AntelopeJS Cloud has no such environment"],
  ] as const) {
    it(`blocks the promotion dialog of ${from}: ${title}`, () => {
      const dialog = promoteDialog(ok, from);

      assert.deepEqual([dialog.title, dialog.blocked], [title, true]);
    });
  }

  it("blocks the dialogs while the environments cannot be read, and says why above the table", () => {
    const revoked = { kind: "revoked", managed: false } as const;

    assert.deepEqual(
      [
        promoteDialog(revoked, "env-staging").title,
        newEnvironmentDialog(undefined).title,
        environmentsBanner(revoked)?.title,
        environmentsBanner(ok),
        environmentsBanner(undefined),
      ],
      [
        "Your AntelopeJS Cloud sign-in was revoked",
        "No AntelopeJS Cloud project",
        "Your AntelopeJS Cloud sign-in was revoked",
        null,
        null,
      ],
    );
  });

  it("names the refused token of a development environment and links no page to sign in on", () => {
    const refused = { kind: "revoked", managed: true } as const;
    const banner = environmentsBanner(refused);

    assert.deepEqual(
      [
        banner?.title,
        banner?.actions,
        promoteDialog(refused, "env-staging").title,
      ],
      [
        "AntelopeJS Cloud no longer accepts this environment's token",
        undefined,
        "AntelopeJS Cloud no longer accepts this environment's token",
      ],
    );
  });

  it("offers to copy the services of a durable environment, Production by default", () => {
    const dialog = newEnvironmentDialog(ok);
    const cloneFrom = dialog.fields?.find(({ id }) => id === "cloneFrom");

    assert.deepEqual(
      dialog.fields?.map(({ id }) => id),
      ["name", "branch", "cloneFrom"],
    );
    assert.equal(cloneFrom?.defaultValue, "env-production");
    assert.deepEqual(cloneFrom?.component.options, {
      deselectable: true,
      items: [
        { label: "Preview", value: "env-preview" },
        { label: "Staging", value: "env-staging" },
        { label: "Production", value: "env-production" },
        { label: "Qa", value: "env-qa" },
      ],
    });
  });
});
