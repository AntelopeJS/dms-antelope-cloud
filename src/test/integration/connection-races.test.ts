import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { configureCloudModule } from "../../config";
import {
  resumeDeviceFlows,
  stopDeviceFlows,
} from "../../connection/device-flow";
import {
  eventually,
  postRoute,
  readBanner,
  readItems,
  readState,
  signIn,
  titleOf,
  withMockCloud,
} from "../helpers/connection";
import { MOCK_CLOUD_PORT, TEST_SECRET_KEY } from "../stack";

const TOKEN_LATENCY_MS = 1_500;
const SETTLE_MS = 1_000;
const DEVICE_LATENCY_MS = 3_000;
const CONCURRENT_DEVICE_LATENCY_MS = 500;

/**
 * Polls the stored sign-ins from a second copy of the poller, as a second
 * replica of the backend does: its own timers, the same database and cloud.
 */
async function startSecondPoller(): Promise<void> {
  configureCloudModule({
    apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
    secretKey: TEST_SECRET_KEY,
  });
  await resumeDeviceFlows();
}

describe("Connection page sign-in races", () => {
  const cloud = withMockCloud();

  for (const route of ["/cancel", "/sign-out"] as const) {
    it(`forgets the sign-in on ${route} while the cloud hands out its token`, async () => {
      await postRoute("/connect");
      cloud().setLatency({ token: TOKEN_LATENCY_MS });
      cloud().decideDevice("approve");
      await eventually(
        async () => cloud().tokens.length,
        (count) => count === 1,
      );

      const forget = await postRoute(route);
      await sleep(TOKEN_LATENCY_MS + SETTLE_MS);

      assert.equal(forget.status, 200);
      assert.equal(cloud().tokens.length, 1);
      assert.deepEqual(await readState(), { connected: false });
      assert.equal(
        titleOf(await readBanner()),
        "Not connected to Antelope Cloud",
      );
    });
  }

  it("keeps a signed-in workspace when a Cancel from an older page arrives", async () => {
    await signIn(cloud());

    const cancel = await postRoute("/cancel");

    assert.equal(cancel.status, 200);
    assert.deepEqual(await readState(), { connected: true });
  });

  it("refuses a Connect that read a sign-in approved before it could start, and keeps that sign-in", async () => {
    await postRoute("/connect");
    cloud().setLatency({ device: DEVICE_LATENCY_MS, token: SETTLE_MS });
    cloud().decideDevice("approve");

    const again = postRoute("/connect");
    const approved = await eventually(readState, ({ connected }) => connected);

    assert.deepEqual(approved, { connected: true });
    assert.equal((await again).status, 409);
    assert.equal(cloud().deviceCodes.length, 2);
    assert.deepEqual(await readState(), { connected: true });
    assert.equal((await readItems("/workspace"))[0].value, "Acme");
  });

  it("starts the sign-in of both Connects that race from a disconnected workspace", async () => {
    cloud().setLatency({ device: CONCURRENT_DEVICE_LATENCY_MS });

    const answers = await Promise.all([
      postRoute("/connect"),
      postRoute("/connect"),
    ]);

    assert.deepEqual(
      answers.map(({ status }) => status),
      [200, 200],
    );
    assert.equal(cloud().deviceCodes.length, 2);
    assert.equal((await readState()).emptyState?.title, "Your code");
  });

  describe("with a second poller", () => {
    afterEach(() => stopDeviceFlows());

    it("signs in once when two pollers trade the same approved code", async () => {
      await postRoute("/connect");
      await startSecondPoller();
      cloud().setLatency({ token: TOKEN_LATENCY_MS });
      cloud().decideDevice("approve");

      const settled = await eventually(
        readBanner,
        (banner) => banner?.title !== "Waiting for approval",
      );
      await sleep(SETTLE_MS);

      assert.equal(cloud().tokens.length, 1);
      assert.equal(titleOf(settled), "Choose the project this DMS publishes");
      assert.deepEqual(await readState(), { connected: true });
    });
  });
});
