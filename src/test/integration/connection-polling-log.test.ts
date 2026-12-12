import assert from "node:assert/strict";
import { Logging } from "@antelopejs/interface-core/logging";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import { eventually, postRoute, withMockCloud } from "../helpers/connection";

const TOKEN_POLL = "POST /api/cloud/cli/token";

describe("Log of the device sign-in while nobody approved it", () => {
  const cloud = withMockCloud();

  it("logs each poll AntelopeJS Cloud answers pending at debug level, never as a warning", async () => {
    const logs: Log[] = [];
    const keep = (log: Log): void => {
      if (log.channel === "antelope-cloud") logs.push(log);
    };
    const pendingLogs = (): Log[] =>
      logs.filter(({ args }) =>
        args.map(String).join(" ").includes("authorization_pending"),
      );
    logEvents.register(keep);
    let pending: Log[];
    try {
      await postRoute("/connect");
      pending = await eventually(
        async () => pendingLogs(),
        (found) => found.length >= 2,
      );
    } finally {
      logEvents.unregister(keep);
    }

    const polls = cloud().requests.filter((key) => key === TOKEN_POLL).length;
    assert.ok(polls >= 2, "the sign-in was polled twice");
    assert.ok(pending.length >= 2, "each poll was logged");
    assert.deepEqual(
      pending.map(({ levelId }) => levelId),
      pending.map(() => Logging.Level.DEBUG),
    );
    assert.deepEqual(
      logs.filter(({ levelId }) => levelId >= Logging.Level.WARN),
      [],
    );
  });
});
