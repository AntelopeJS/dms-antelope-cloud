import assert from "node:assert/strict";
import { deriveSealingKey, open, seal } from "../../connection/seal";

const KEY = deriveSealingKey("a-secret-key-of-thirty-two-chars");
const TOKEN = "acl_live_token_value";

describe("sealing a secret for a tenant", () => {
  it("opens for the tenant it was sealed for", () => {
    assert.equal(open(KEY, "tenant-a", seal(KEY, "tenant-a", TOKEN)), TOKEN);
  });

  it("stores neither the secret nor an encoding of it", () => {
    const sealed = seal(KEY, "tenant-a", TOKEN);

    assert.doesNotMatch(JSON.stringify(sealed), new RegExp(TOKEN));
    assert.notEqual(Buffer.from(sealed.data, "base64").toString(), TOKEN);
  });

  it("gives a different ciphertext each time", () => {
    assert.notEqual(
      seal(KEY, "tenant-a", TOKEN).data,
      seal(KEY, "tenant-a", TOKEN).data,
    );
  });

  it("refuses to open for another tenant", () => {
    const sealed = seal(KEY, "tenant-a", TOKEN);

    assert.throws(() => open(KEY, "tenant-b", sealed));
  });

  it("refuses to open with another key", () => {
    const sealed = seal(KEY, "tenant-a", TOKEN);
    const otherKey = deriveSealingKey("another-secret-key-of-32-chars!!");

    assert.throws(() => open(otherKey, "tenant-a", sealed));
  });

  it("refuses an altered ciphertext", () => {
    const sealed = seal(KEY, "tenant-a", TOKEN);
    const data = Buffer.from(sealed.data, "base64");
    data[0] ^= 1;

    assert.throws(() =>
      open(KEY, "tenant-a", { ...sealed, data: data.toString("base64") }),
    );
  });
});
