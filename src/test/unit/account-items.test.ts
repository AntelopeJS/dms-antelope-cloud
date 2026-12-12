import assert from "node:assert/strict";
import { accountItems } from "../../connection/content";
import type { ConnectionView } from "../../connection/view";

const CONNECTED = {
  state: "connected",
  managed: false,
  workspace: { id: "ws-acme", name: "Acme" },
  projectId: null,
  connectedAt: new Date("2026-11-10T10:00:00Z"),
} as const satisfies Omit<
  Extract<ConnectionView, { state: "connected"; managed: false }>,
  "connectedBy"
>;

function connectedBy(view: ConnectionView) {
  return accountItems(view).find(({ id }) => id === "connectedBy")?.value;
}

describe("Connection account items", () => {
  it("names who signed the workspace in", () => {
    assert.equal(
      connectedBy({ ...CONNECTED, connectedBy: "Camille Laurent" }),
      "Camille Laurent",
    );
  });

  it("says a deleted user signed the workspace in once the name is erased", () => {
    assert.equal(
      connectedBy({ ...CONNECTED, connectedBy: null }),
      "A deleted user",
    );
  });
});
