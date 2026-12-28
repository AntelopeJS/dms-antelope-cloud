import assert from "node:assert/strict";
import { connectionBanner } from "../../connection/content";

const MINUTE_MS = 60_000;

describe("Connection banner of a sign-in waiting for approval", () => {
  for (const { left, text } of [
    { left: 10, text: "Confirm the code below within 10 minutes." },
    { left: 2.5, text: "Confirm the code below within 3 minutes." },
    { left: 0.5, text: "Confirm the code below within 1 minute." },
  ]) {
    it(`gives the time left, not the time the code was issued for: ${left} minutes`, () => {
      const banner = connectionBanner(
        {
          state: "pending",
          userCode: "WDJB-MJHT",
          verificationUri: "https://console.example.test/device",
          verificationUriComplete:
            "https://console.example.test/device?user_code=WDJB-MJHT",
          startedAt: new Date(Date.now() - (10 - left) * MINUTE_MS),
          expiresAt: new Date(Date.now() + left * MINUTE_MS),
        },
        undefined,
      );

      assert.equal(banner?.description, text);
    });
  }
});
