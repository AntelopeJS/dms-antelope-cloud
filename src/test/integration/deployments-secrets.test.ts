import assert from "node:assert/strict";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentPath,
  deploymentsPath,
  logsPath,
  read,
} from "../helpers/deployments";
import { openStream } from "../helpers/sse";

const READ_PATHS = [
  deploymentsPath("/gate"),
  deploymentsPath("/list"),
  deploymentsPath(
    "/publish-steps",
    `?environment=env-preview&commit=${"c".repeat(40)}`,
  ),
  deploymentPath("dep-production-2", "/facts"),
  deploymentPath("dep-production-2", "/steps"),
  deploymentPath("dep-production-2", "/rollback-banner"),
  deploymentPath("dep-production-4", "/failure"),
  logsPath("/gate"),
  logsPath("/sources"),
];

describe("Deployments and Logs secrecy", () => {
  const cloud = withMockCloud();

  it("never sends the workspace's AntelopeJS Cloud token to the browser", async () => {
    await connectProject(cloud());

    const answers = await Promise.all(
      READ_PATHS.map(async (path) => JSON.stringify((await read(path)).body)),
    );
    const stream = await openStream(
      logsPath(
        "/stream",
        "?environment=env-production&service=svc-production-web",
      ),
    );
    const frames = await stream.until((shown) => shown.length >= 3);
    stream.close();
    const sent = [...answers, ...frames.map(({ data }) => data)].join("\n");

    assert.equal(cloud().tokens.length, 1);
    assert.ok(sent.includes("Listening on port 3000"));
    assert.ok(!sent.includes(cloud().tokens[0]));
  });
});
