import assert from "node:assert/strict";
import type { StoredConnection } from "../../connection/store";
import { toView } from "../../connection/view";

const SEALED = { iv: "aXY=", tag: "dGFn", data: "c2VjcmV0" };
const STARTED_AT = new Date("2026-11-10T10:00:00Z");
const EXPIRES_AT = new Date("2026-11-10T10:15:00Z");
const CONNECTED_AT = new Date("2026-11-10T10:05:00Z");

const PENDING: StoredConnection = {
  _id: "tenant-a",
  state: "pending",
  device: SEALED,
  userCode: "WDJB-MJHT",
  verificationUri: "https://console.example.test/device",
  verificationUriComplete:
    "https://console.example.test/device?user_code=WDJB-MJHT",
  expiresAt: EXPIRES_AT,
  intervalS: 5,
  startedBy: { userId: "user-camille", name: "Camille Laurent" },
  startedAt: STARTED_AT,
};

const CONNECTED: StoredConnection = {
  _id: "tenant-a",
  state: "connected",
  token: SEALED,
  workspaceId: "ws-acme",
  workspaceName: "Acme",
  projectId: "prj-acme-shop",
  connectedBy: { userId: "user-camille", name: "Camille Laurent" },
  connectedAt: CONNECTED_AT,
};

describe("connection view", () => {
  it("reads no document as disconnected", () => {
    assert.deepEqual(toView(undefined, STARTED_AT), { state: "disconnected" });
  });

  it("shows a pending sign-in's code and link, without its device code", () => {
    assert.deepEqual(toView(PENDING, STARTED_AT), {
      state: "pending",
      userCode: "WDJB-MJHT",
      verificationUri: "https://console.example.test/device",
      verificationUriComplete:
        "https://console.example.test/device?user_code=WDJB-MJHT",
      startedAt: STARTED_AT,
      expiresAt: EXPIRES_AT,
    });
  });

  it("reads a pending sign-in past its expiry as expired", () => {
    assert.deepEqual(toView(PENDING, EXPIRES_AT), {
      state: "failed",
      reason: "expired",
    });
  });

  it("shows a signed-in workspace and its project, without its token", () => {
    assert.deepEqual(toView(CONNECTED, CONNECTED_AT), {
      state: "connected",
      managed: false,
      workspace: { id: "ws-acme", name: "Acme" },
      projectId: "prj-acme-shop",
      connectedBy: "Camille Laurent",
      connectedAt: CONNECTED_AT,
    });
  });

  it("shows no name for a workspace signed in by a user since deleted", () => {
    assert.deepEqual(
      toView({ ...CONNECTED, connectedBy: null }, CONNECTED_AT),
      {
        state: "connected",
        managed: false,
        workspace: { id: "ws-acme", name: "Acme" },
        projectId: "prj-acme-shop",
        connectedBy: null,
        connectedAt: CONNECTED_AT,
      },
    );
  });

  it("shows a managed connection with its project and nothing a person signed in", () => {
    assert.deepEqual(
      toView(
        {
          _id: "tenant-a",
          state: "connected",
          managed: true,
          projectId: "prj-acme-shop",
        },
        CONNECTED_AT,
      ),
      { state: "connected", managed: true, projectId: "prj-acme-shop" },
    );
  });

  it("keeps the reason of a failed sign-in", () => {
    assert.deepEqual(
      toView(
        { _id: "tenant-a", state: "failed", reason: "denied", at: STARTED_AT },
        STARTED_AT,
      ),
      { state: "failed", reason: "denied" },
    );
  });
});
