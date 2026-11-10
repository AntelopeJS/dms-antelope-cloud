import assert from "node:assert/strict";
import { parseConfig } from "../../config";

describe("apiUrl option", () => {
  it("defaults to the production Antelope Cloud API", () => {
    assert.equal(parseConfig({}).apiUrl.href, "https://api.antelopejs.cloud/");
  });

  for (const apiUrl of ["not a url", "ftp://api.example.test", "/api"]) {
    it(`rejects ${JSON.stringify(apiUrl)} at startup, naming the option`, () => {
      assert.throws(() => parseConfig({ apiUrl }), /apiUrl/);
    });
  }
});
