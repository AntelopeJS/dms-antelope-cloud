import assert from "node:assert/strict";
import {
  type CloudRefusals,
  cloudRefusal,
  conflict,
  unprocessable,
} from "../../connection/refusals";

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
});
