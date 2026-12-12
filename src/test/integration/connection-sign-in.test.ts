import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  actionTargets,
  connectionPath,
  eventually,
  postRoute,
  readBanner,
  readItems,
  readState,
  signIn,
  titleOf,
  withMockCloud,
} from "../helpers/connection";
import { moduleDocuments, onlyOnMongo } from "../helpers/mongo";
import { MOCK_CLOUD_PORT } from "../stack";

const MOCK_ORIGIN = `http://127.0.0.1:${MOCK_CLOUD_PORT}`;
const ONE_POLL_AND_MORE_MS = 2_500;
const ONE_MINUTE_MS = 60_000;
const SLOW_DOWN_TEST_MS = 20_000;

const storedSchema = z.array(z.object({ intervalS: z.number().optional() }));

async function storedInterval(): Promise<number | undefined> {
  const [stored] = storedSchema.parse(await moduleDocuments());
  return stored?.intervalS;
}

describe("Connection page sign-in", () => {
  onlyOnMongo();
  const cloud = withMockCloud();

  it("starts a device sign-in on Connect and shows its code and link", async () => {
    const connect = await postRoute("/connect");

    assert.equal(connect.status, 200);
    assert.deepEqual(cloud().requests, ["POST /api/cloud/cli/device"]);
    assert.deepEqual((await readState()).emptyState, {
      title: "Your code",
      code: { content: "MOCK-CODE" },
      actions: [
        {
          label: "Open 127.0.0.1:5198/cloud/device",
          to: `${MOCK_ORIGIN}/cloud/device?user_code=MOCK-CODE`,
        },
      ],
    });
    const banner = await readBanner();
    assert.equal(banner?.title, "Waiting for approval");
    assert.deepEqual(actionTargets(banner), [
      ["Cancel", connectionPath("/cancel")],
    ]);
  });

  it("signs the workspace in once the code is approved, and names it", async () => {
    await postRoute("/connect");
    cloud().decideDevice("approve");

    const state = await eventually(readState, ({ connected }) => connected);

    assert.deepEqual(state, { connected: true });
    assert.deepEqual((await readItems("/workspace"))[0], {
      label: "Workspace",
      value: "Acme",
      detail: "ws-acme",
    });
    const [by, at, credentials] = await readItems("/account");
    assert.deepEqual([by.label, by.value], ["Connected by", "Test Owner"]);
    assert.equal(at.label, "Connected");
    assert.ok(Math.abs(Date.parse(at.value) - Date.now()) < ONE_MINUTE_MS);
    assert.deepEqual(
      [credentials.label, credentials.value],
      ["Credentials", "Encrypted on this server"],
    );
    const banner = await readBanner();
    assert.equal(titleOf(banner), "Choose the project this DMS publishes");
    assert.deepEqual(actionTargets(banner), [
      ["Choose project", connectionPath("/project")],
      ["Open first-run setup", "/modules/antelope-cloud/setup"],
    ]);
  });

  it("reads a denied code as refused and an expired one as expired", async () => {
    const titles = [];
    for (const decision of ["deny", "expire"] as const) {
      await postRoute("/connect");
      cloud().decideDevice(decision);
      const banner = await eventually(
        readBanner,
        (read) => read?.title !== "Waiting for approval",
      );
      titles.push([banner?.title, banner?.actions[0].label]);
    }

    assert.deepEqual(titles, [
      ["The sign-in was refused", "Connect again"],
      ["The code expired before it was approved", "Connect again"],
    ]);
    assert.deepEqual(await readState(), { connected: false });
  });

  it("polls 5 s slower once the cloud asks it to slow down, and still signs in", async function () {
    this.timeout(SLOW_DOWN_TEST_MS);
    cloud().slowDown(1);
    await postRoute("/connect");

    const interval = await eventually(storedInterval, (value) => value !== 1);
    cloud().decideDevice("approve");
    const state = await eventually(readState, ({ connected }) => connected);

    assert.equal(interval, 6);
    assert.deepEqual(state, { connected: true });
  });

  it("forgets a cancelled sign-in, even when its code is approved later", async () => {
    await postRoute("/connect");

    const cancel = await postRoute("/cancel");
    cloud().decideDevice("approve");
    await sleep(ONE_POLL_AND_MORE_MS);

    assert.equal(cancel.status, 200);
    assert.deepEqual(await readState(), { connected: false });
    assert.equal(
      titleOf(await readBanner()),
      "Not connected to AntelopeJS Cloud",
    );
    assert.deepEqual(cloud().tokens, []);
  });

  it("shows a token the cloud refuses as revoked, and lets the owner sign in again", async () => {
    await signIn(cloud());
    const whileValid = await postRoute("/connect");
    cloud().revokeTokens();

    const banner = await readBanner();
    const again = await postRoute("/connect");

    assert.equal(whileValid.status, 409);
    assert.equal(banner?.title, "Your AntelopeJS Cloud sign-in was revoked");
    assert.deepEqual(actionTargets(banner), [
      ["Sign in again", connectionPath("/connect")],
    ]);
    assert.equal(again.status, 200);
    assert.equal((await readState()).emptyState?.title, "Your code");
  });
});
