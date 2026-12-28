import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db/models";
import { addOwner, callApi, type OtherOwner } from "../helpers/api";
import { withMockCloud } from "../helpers/connection";
import { connectProject, logsPath } from "../helpers/deployments";
import { openStream, type SseFrame, type SseStream } from "../helpers/sse";

const WEB = "svc-production-web";
const STREAM = logsPath(
  "/stream",
  `?environment=env-production&service=${WEB}`,
);
/** Longer than the 15 s between two checks of the access of an open stream. */
const PAST_A_CHECK_MS = 17_000;

function lines(frames: readonly SseFrame[]): SseFrame[] {
  return frames.filter(({ event }) => event === "line");
}

function outcome(stream: SseStream) {
  const after = lines(stream.frames).slice(2);
  return {
    ended: stream.ended,
    received: after.map(({ data }) => String(JSON.parse(data).message)),
  };
}

describe("Logs page stream after its reader lost access", () => {
  const cloud = withMockCloud();
  let added: OtherOwner[] = [];

  afterEach(async () => {
    for (const { userId } of added) await GetModel(UserModel).delete(userId);
    added = [];
  });

  it("ends for a reader whose session ended or who is no longer an owner, and goes on for the others", async function () {
    this.timeout(60_000);
    await connectProject(cloud());
    const signedOut = await addOwner("signed-out");
    const demoted = await addOwner("demoted");
    const kept = await addOwner("kept");
    added = [signedOut, demoted, kept];
    const streams = await Promise.all(
      added.map(({ token }) => openStream(STREAM, token)),
    );
    for (const stream of streams) {
      await stream.until((frames) => lines(frames).length === 2);
    }

    await signedOut.signOut();
    await GetModel(UserModel).update(demoted.userId, { owner: false });
    const refused = await Promise.all(
      added.map(async ({ token }) => {
        const answer = await callApi(logsPath("/gate"), token);
        return answer.status;
      }),
    );
    await sleep(PAST_A_CHECK_MS);
    cloud().deployments.log(WEB, { level: "info", message: "Secret line" });
    await streams[2].until((frames) => lines(frames).length === 3);
    const outcomes = streams.map(outcome);
    for (const stream of streams) stream.close();

    assert.deepEqual(refused, [401, 403, 200]);
    assert.deepEqual(outcomes, [
      { ended: true, received: [] },
      { ended: true, received: [] },
      { ended: false, received: ["Secret line"] },
    ]);
  });
});
