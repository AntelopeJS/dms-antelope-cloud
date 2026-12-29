import assert from "node:assert/strict";
import {
  CLOUD_UNREACHABLE,
  type CloudRefusals,
  cloudRefusal,
  conflict,
  NOT_CONNECTED,
  refuse,
  unprocessable,
} from "../../connection/refusals";
import { refuseRead } from "../../pages/project-guard";

const NOT_GRANTED = "cloud.errors.projects.repository_not_granted";

const REFUSALS: CloudRefusals = {
  missing: unprocessable("unknown_project"),
  codes: new Map([[NOT_GRANTED, unprocessable("repository_not_visible")]]),
};

describe("the refusal of a call whose token AntelopeJS Cloud refuses", () => {
  it("names the token of a development environment, not a sign-in nobody can do again there", () => {
    assert.deepEqual(
      cloudRefusal({ kind: "revoked", managed: true }, REFUSALS),
      conflict("environment_token_revoked"),
    );
  });

  it("still answers a person's revoked sign-in as sign_in_revoked", () => {
    assert.deepEqual(
      cloudRefusal({ kind: "revoked", managed: false }, REFUSALS),
      conflict("sign_in_revoked"),
    );
  });
});

describe("the refusal of a call AntelopeJS Cloud forbids", () => {
  it("says the access does not allow it, not that the sign-in was revoked or a change refused", () => {
    assert.deepEqual(
      cloudRefusal(
        { kind: "forbidden", code: "cloud.errors.access.forbidden" },
        REFUSALS,
      ),
      conflict("cloud_forbidden"),
    );
  });

  it("keeps the refusal a page gives the code of a 403, as a repository GitHub does not grant is one", () => {
    assert.deepEqual(
      cloudRefusal({ kind: "forbidden", code: NOT_GRANTED }, REFUSALS),
      unprocessable("repository_not_visible"),
    );
  });

  it("still says a request AntelopeJS Cloud refused with another status was refused", () => {
    assert.deepEqual(
      cloudRefusal(
        { kind: "refused", status: 409, code: "cloud.errors.other" },
        REFUSALS,
      ),
      conflict("cloud_refused"),
    );
  });

  it("maps missing and unreachable Cloud reads to the page refusal and 502", () => {
    assert.deepEqual(
      cloudRefusal({ kind: "missing" }, REFUSALS),
      unprocessable("unknown_project"),
    );
    assert.deepEqual(
      cloudRefusal({ kind: "unreachable" }, REFUSALS),
      CLOUD_UNREACHABLE,
    );
  });
});

describe("refuseRead and HTTP refusal formatting", () => {
  it("turns each failed Cloud read into its HTTP status and i18n message key", () => {
    const cases = [
      [{ kind: "revoked", managed: false } as const, 409, "sign_in_revoked"],
      [
        { kind: "revoked", managed: true } as const,
        409,
        "environment_token_revoked",
      ],
      [{ kind: "missing" } as const, 422, "unknown_project"],
      [
        { kind: "forbidden", code: "cloud.errors.access.forbidden" } as const,
        409,
        "cloud_forbidden",
      ],
      [{ kind: "unreachable" } as const, 502, "cloud_unreachable"],
    ] as const;

    for (const [failure, status, error] of cases) {
      const result = refuseRead(failure);
      assert.equal(result.getStatus(), status);
      assert.deepEqual(JSON.parse(result.getBody()), {
        error,
        message: `$dms_antelope_cloud.errors.${error}`,
      });
    }
  });

  it("formats not_connected and no_project refusals as 409 conflicts", () => {
    for (const [refusal, error] of [
      [NOT_CONNECTED, "not_connected"],
      [conflict("no_project"), "no_project"],
    ] as const) {
      const result = refuse(refusal);
      assert.equal(result.getStatus(), 409);
      assert.deepEqual(JSON.parse(result.getBody()), {
        error,
        message: `$dms_antelope_cloud.errors.${error}`,
      });
    }
  });
});
