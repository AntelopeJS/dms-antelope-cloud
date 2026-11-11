import assert from "node:assert/strict";
import { postRoute, signIn, withMockCloud } from "../helpers/connection";
import { withProjectModules } from "../helpers/project";
import { readGuard } from "../helpers/resources";

const CONNECTION_PAGE = "/modules/antelope-cloud/connection";

describe("Resources page connection guard", () => {
  const cloud = withMockCloud();
  withProjectModules();

  it("sends a workspace that is not connected to the Connection page", async () => {
    const guard = await readGuard();

    assert.equal(guard.ready, false);
    assert.equal(guard.emptyState?.title, "Not connected to AntelopeJS Cloud");
    assert.deepEqual(guard.emptyState?.actions, [
      { label: "Open Connection", to: CONNECTION_PAGE },
    ]);
  });

  it("asks a connected workspace without a project to choose one", async () => {
    await signIn(cloud());

    const guard = await readGuard();

    assert.equal(guard.ready, false);
    assert.equal(guard.emptyState?.title, "No project chosen");
    assert.deepEqual(guard.emptyState?.actions, [
      { label: "Open Connection", to: CONNECTION_PAGE },
    ]);
  });

  it("tells a revoked sign-in to sign in again", async () => {
    await signIn(cloud());
    await postRoute("/project", { projectId: "prj-acme-shop" });
    cloud().revokeTokens();

    const guard = await readGuard();

    assert.equal(guard.ready, false);
    assert.equal(
      guard.emptyState?.title,
      "Your AntelopeJS Cloud sign-in was revoked",
    );
  });
});
