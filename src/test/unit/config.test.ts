import assert from "node:assert/strict";
import { parseConfig } from "../../config";
import { open, seal } from "../../connection/seal";

const SECRET_KEY = "a-secret-key-of-thirty-two-chars";

describe("apiUrl option", () => {
  it("defaults to the production Antelope Cloud API", () => {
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
  it("refuses to start without it, naming the option", () => {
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
