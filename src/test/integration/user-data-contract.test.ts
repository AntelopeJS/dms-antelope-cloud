import assert from "node:assert/strict";
import { ExecuteHooks, Hook } from "@antelopejs/interface-dms/hooks";
import { assertUserDataContract } from "@antelopejs/interface-dms/user-data-contract";
import { configureCloudModule } from "../../config";
import * as actions from "../../connection/actions";
import {
  resumeDeviceFlows,
  stopDeviceFlows,
} from "../../connection/device-flow";
import { type Actor, ConnectionRow, connections } from "../../connection/store";
import { existingDraft, SetupRow, setups } from "../../setup/store";
import {
  eventually,
  SIGN_IN_POLL_S,
  withMockCloud,
} from "../helpers/connection";
import {
  clearModuleDocuments,
  insertModuleDocument,
  onlyOnMongo,
} from "../helpers/mongo";
import { MOCK_CLOUD_PORT, TEST_SECRET_KEY } from "../stack";

const OTHER_TENANT_ID = "tenant-user-data-contract-pending";
const SEALED = { iv: "aXY=", tag: "dGFn", data: "c2VjcmV0" };
const CONNECTED_AT = new Date("2026-11-10T10:05:00Z");

function legacyConnected(tenantId: string, connectedBy: Actor | string) {
  return {
    _id: tenantId,
    state: "connected",
    token: SEALED,
    workspaceId: "ws-legacy",
    workspaceName: "Legacy",
    projectId: null,
    connectedBy,
    connectedAt: CONNECTED_AT,
  };
}

function legacyPending(tenantId: string, startedBy: Actor | string) {
  return {
    _id: tenantId,
    state: "pending",
    device: SEALED,
    userCode: "WDJB-MJHT",
    verificationUri: "https://console.example.test/device",
    verificationUriComplete:
      "https://console.example.test/device?user_code=WDJB-MJHT",
    expiresAt: new Date("2126-11-10T10:15:00Z"),
    intervalS: 5,
    startedBy,
    startedAt: CONNECTED_AT,
  };
}

async function actorOf(tenantId: string): Promise<Actor> {
  const row = await connections().read(tenantId);
  if (row?.state === "connected") return row.connectedBy;
  if (row?.state === "pending") return row.startedBy;
  throw new Error(`${tenantId} has no signed-in or pending connection`);
}

describe("User data the module keeps", () => {
  onlyOnMongo();
  const cloud = withMockCloud();

  afterEach(async () => {
    stopDeviceFlows();
    await clearModuleDocuments();
  });

  it("erases the sign-ins a deleted user started and finished", async () => {
    await assertUserDataContract({
      userData: "erased",
      tables: [ConnectionRow],
      async store({ userId, tenantId }) {
        configureCloudModule({
          apiUrl: `http://127.0.0.1:${MOCK_CLOUD_PORT}`,
          secretKey: TEST_SECRET_KEY,
        });
        await resumeDeviceFlows();
        const actor = { userId, name: "Contract User" };
        cloud().setNextDeviceInterval(SIGN_IN_POLL_S);
        await actions.connect(tenantId, actor);
        cloud().decideDevice("approve");
        const stored = await eventually(
          () => connections().read(tenantId),
          (row) => row?.state === "connected",
        );
        assert.equal(stored?.state, "connected");
        await actions.connect(OTHER_TENANT_ID, actor);
      },
    });
  });

  it("keeps no user data in the first-run setup", async () => {
    await assertUserDataContract({
      userData: "none",
      tables: [SetupRow],
      async store({ tenantId }) {
        await setups().chooseProject(tenantId, existingDraft("prj-acme-shop"));
      },
    });
  });

  it("erases a bare name an earlier version stored from the workspaces of the deleted user only", async () => {
    const ids = {
      member: "tenant-legacy-member",
      memberPending: "tenant-legacy-member-pending",
      stranger: "tenant-legacy-stranger",
      strangerPending: "tenant-legacy-stranger-pending",
      colleague: "tenant-legacy-colleague",
    };
    await insertModuleDocument(
      "connections",
      legacyConnected(ids.member, "Legacy Name"),
    );
    await insertModuleDocument(
      "connections",
      legacyPending(ids.memberPending, "Legacy Name"),
    );
    await insertModuleDocument(
      "connections",
      legacyConnected(ids.stranger, "Legacy Name"),
    );
    await insertModuleDocument(
      "connections",
      legacyPending(ids.strangerPending, "Legacy Name"),
    );
    await insertModuleDocument(
      "connections",
      legacyConnected(ids.colleague, { userId: "user-colleague", name: "Eve" }),
    );

    await ExecuteHooks(Hook.USER_DELETED, {
      userId: "user-legacy",
      email: "legacy@example.test",
      tenantIds: [ids.member, ids.memberPending, ids.colleague],
      reason: "self",
    });

    assert.equal(await actorOf(ids.member), null);
    assert.equal(await connections().read(ids.memberPending), undefined);
    assert.deepEqual(await actorOf(ids.stranger), {
      userId: null,
      name: "Legacy Name",
    });
    assert.deepEqual(await actorOf(ids.strangerPending), {
      userId: null,
      name: "Legacy Name",
    });
    assert.deepEqual(await actorOf(ids.colleague), {
      userId: "user-colleague",
      name: "Eve",
    });
  });
});
