import assert from "node:assert/strict";
import { webUrl } from "../../web-url";

describe("addresses AntelopeJS Cloud gives", () => {
  it("keeps an http or https address as it is", () => {
    assert.equal(
      webUrl("https://app.example.test/"),
      "https://app.example.test/",
    );
    assert.equal(
      webUrl("http://127.0.0.1:4010/x?y=1"),
      "http://127.0.0.1:4010/x?y=1",
    );
  });

  it("takes any other address as no link", () => {
    for (const address of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "//app.example.test",
      "/modules/antelope-cloud",
      "app.example.test",
      "",
      null,
      undefined,
    ]) {
      assert.equal(webUrl(address), null);
    }
  });
});
