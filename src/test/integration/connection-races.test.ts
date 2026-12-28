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
  startSignIn,
  titleOf,
  withMockCloud,
} from "../helpers/connection";
import type { MockCloud } from "../mock-cloud";
import { MOCK_CLOUD_PORT, TEST_SECRET_KEY } from "../stack";

const DEVICE_REQUEST = "POST /api/cloud/cli/device";
const TOKEN_REQUEST = "POST /api/cloud/cli/token";
const TOKEN_LATENCY_MS = 300;
const SETTLE_MS = 300;
const CONCURRENT_DEVICE_LATENCY_MS = 500;

async function startSecondReplicaPoller(): Promise<void> {
  configureCloudModule({
    apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
    secretKey: TEST_SECRET_KEY,
  });
  await resumeDeviceFlows();
}

/** Approves the sign-in, and holds the answer that hands out its token until the function it gives is called. */
async function approveAndHoldToken(mock: MockCloud): Promise<() => void> {
  const release = mock.holdAnswers(
    (request) => request === TOKEN_REQUEST && mock.tokens.length > 0,
  );
  mock.decideDevice("approve");
  await eventually(
    async () => mock.tokens.length,
    (count) => count === 1,
  );
  return release;
}

describe("Connection page sign-in races", () => {
  const cloud = withMockCloud();

  for (const route of ["/cancel", "/sign-out"] as const) {
    it(`forgets the sign-in on ${route} while the cloud hands out its token`, async () => {
      await startSignIn(cloud());
      const handOutToken = await approveAndHoldToken(cloud());

      const forget = await postRoute(route);
      handOutToken();
      await sleep(SETTLE_MS);

      assert.equal(forget.status, 200);
      assert.equal(cloud().tokens.length, 1);
      assert.deepEqual(await readState(), { connected: false });
      assert.equal(
        titleOf(await readBanner()),
        "Not connected to AntelopeJS Cloud",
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
    await startSignIn(cloud());
    const handOutToken = await approveAndHoldToken(cloud());
    const startDevice = cloud().holdRequests(
      (request) => request === DEVICE_REQUEST,
    );

    const again = postRoute("/connect");
    await eventually(
      async () => cloud().requests.filter((key) => key === DEVICE_REQUEST),
      (asked) => asked.length === 2,
    );
    handOutToken();
    const approved = await eventually(readState, ({ connected }) => connected);
    startDevice();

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
      await startSignIn(cloud());
      await startSecondReplicaPoller();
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
