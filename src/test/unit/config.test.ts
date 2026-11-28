import assert from "node:assert/strict";
import { join } from "node:path";
import { parseConfig } from "../../config";
import { open, seal } from "../../connection/seal";

const SECRET_KEY = "a-secret-key-of-thirty-two-chars";

describe("apiUrl option", () => {
  it("defaults to the production AntelopeJS Cloud API", () => {
    assert.equal(
      parseConfig({ secretKey: SECRET_KEY }).apiUrl.href,
      "https://api.antelopejs.cloud/",
    );
  });

  for (const apiUrl of ["not a url", "ftp://api.example.test", "/api"]) {
    it(`rejects ${JSON.stringify(apiUrl)} at startup, naming the option`, () => {
      assert.throws(
        () => parseConfig({ apiUrl, secretKey: SECRET_KEY }),
        /apiUrl/,
      );
    });
  }
});

describe("secretKey option", () => {
  it("yields no settings without it, naming the option", () => {
    assert.throws(() => parseConfig({}), /secretKey/);
  });

  it("refuses a key shorter than 32 characters, naming the option", () => {
    assert.throws(
      () => parseConfig({ secretKey: SECRET_KEY.slice(1) }),
      /secretKey/,
    );
  });

  it("derives the same sealing key from the same secret, and another from another", () => {
    const sealed = seal(
      parseConfig({ secretKey: SECRET_KEY }).sealingKey,
      "default",
      "a token",
    );

    assert.equal(
      open(
        parseConfig({ secretKey: SECRET_KEY }).sealingKey,
        "default",
        sealed,
      ),
      "a token",
    );
    assert.throws(() =>
      open(
        parseConfig({ secretKey: `${SECRET_KEY}!` }).sealingKey,
        "default",
        sealed,
      ),
    );
  });
});

describe("repositoryPath option", () => {
  it("defaults to the folder the process runs in", () => {
    assert.equal(
      parseConfig({ secretKey: SECRET_KEY }).repositoryPath,
      process.cwd(),
    );
  });

  it("resolves a relative path against the folder the process runs in", () => {
    assert.equal(
      parseConfig({ secretKey: SECRET_KEY, repositoryPath: "projects/shop" })
        .repositoryPath,
      join(process.cwd(), "projects", "shop"),
    );
  });
});

describe("promotionFollow option", () => {
  it("reads a promoted environment every 5 seconds for 10 minutes by default", () => {
    assert.deepEqual(parseConfig({ secretKey: SECRET_KEY }).promotionFollow, {
      intervalMs: 5_000,
      limitMs: 600_000,
    });
  });

  for (const promotionFollow of [{ intervalMs: 0 }, { limitMs: 1.5 }]) {
    it(`rejects ${JSON.stringify(promotionFollow)} at startup, naming the option`, () => {
      assert.throws(
        () => parseConfig({ secretKey: SECRET_KEY, promotionFollow }),
        /promotionFollow/,
      );
    });
  }
});

describe("managed option", () => {
  const MANAGED = { token: "managed-token", projectId: "prj-acme-shop" };

  it("is not managed without the option, so a device sign-in stays the way in", () => {
    assert.equal(parseConfig({ secretKey: SECRET_KEY }).managed, null);
  });

  for (const [label, managed] of [
    ["an empty object", {}],
    ["undefined values", { token: undefined, projectId: undefined }],
    ["empty strings, as unset variables read", { token: "", projectId: "" }],
    ["blank strings", { token: " ", projectId: "\n" }],
  ] as const) {
    it(`is not managed with ${label}, as a starter outside a development environment passes it`, () => {
      assert.equal(
        parseConfig({ secretKey: SECRET_KEY, managed }).managed,
        null,
      );
    });
  }

  it("keeps both the token and the project, as a managed connection needs each", () => {
    assert.deepEqual(
      parseConfig({ secretKey: SECRET_KEY, managed: MANAGED }).managed,
      MANAGED,
    );
  });

  for (const managed of [
    { token: MANAGED.token },
    { projectId: MANAGED.projectId },
    { token: MANAGED.token, projectId: "" },
    { token: "", projectId: MANAGED.projectId },
    { token: MANAGED.token, projectId: "  " },
  ]) {
    it(`rejects ${JSON.stringify(managed)} at startup, naming the option: half a connection would read as none`, () => {
      assert.throws(
        () => parseConfig({ secretKey: SECRET_KEY, managed }),
        /managed/,
      );
    });
  }

  it("still needs a secretKey, so managed alone does not make the module run", () => {
    assert.throws(() => parseConfig({ managed: MANAGED }), /secretKey/);
  });
});
