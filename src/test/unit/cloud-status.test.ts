import assert from "node:assert/strict";
import { probeCloud } from "../../cloud-status";
import { parseConfig } from "../../config";
import { startMockCloud } from "../mock-cloud";

describe("cloud API probe", () => {
  it("asks the health route below the path of apiUrl", async () => {
    const mock = await startMockCloud();
    try {
      const { apiUrl } = parseConfig({
        apiUrl: `${mock.origin}/cloud`,
        secretKey: "a-secret-key-of-thirty-two-chars",
      });

      await probeCloud(apiUrl);

      assert.deepEqual(mock.requests, ["GET /cloud/api/cloud/health"]);
    } finally {
      await mock.close();
    }
  });
});
