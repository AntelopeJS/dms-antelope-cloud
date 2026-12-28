import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ExecuteHooks,
  Hook,
  type MemberChange,
} from "@antelopejs/interface-dms/hooks";
import { changeTenantMembers } from "@antelopejs/interface-dms/tenant-members";
import { configureCloudModule } from "../../config";
import * as actions from "../../connection/actions";
import {
  resumeDeviceFlows,
  stopDeviceFlows,
} from "../../connection/device-flow";
import { connections } from "../../connection/store";
import { existingDraft, setups } from "../../setup/store";
import { ownerToken } from "../helpers/api";
import {
  eventually,
  SIGN_IN_POLL_S,
  withMockCloud,
} from "../helpers/connection";
import { clearModuleDocuments, onlyOnMongo } from "../helpers/mongo";
import { TEST_MODULE_OPTIONS } from "../stack";

const DELETED = "tenant-lifecycle-deleted";
const LEFT = "tenant-lifecycle-left";
const KEPT = "tenant-lifecycle-kept";
const LEAVING = { userId: "user-leaving", name: "Leaving Owner" };
const STAYING = { userId: "user-staying", name: "Staying Owner" };
const MANY_POLLS_MS = 300;

async function stateOf(tenantId: string): Promise<string | undefined> {
  return (await connections().read(tenantId))?.state;
}

async function announceChange(change: MemberChange): Promise<void> {
  await changeTenantMembers(LEFT, async () => ({
    changes: [change],
    write: async () => undefined,
  }));
}

describe("What the module keeps once a workspace or an owner is gone", () => {
  onlyOnMongo();
  const cloud = withMockCloud();

  before(ownerToken);

  beforeEach(async () => {
    configureCloudModule(TEST_MODULE_OPTIONS);
    await resumeDeviceFlows();
  });

  afterEach(async () => {
    stopDeviceFlows();
    await clearModuleDocuments();
  });

  async function connect(tenantId: string): Promise<void> {
    cloud().setNextDeviceInterval(SIGN_IN_POLL_S);
    await actions.connect(tenantId, LEAVING);
  }

  async function connected(tenantId: string): Promise<void> {
    await connect(tenantId);
    cloud().decideDevice("approve");
    const state = await eventually(
      () => stateOf(tenantId),
      (value) => value === "connected",
    );
    assert.equal(state, "connected");
    await setups().chooseProject(tenantId, existingDraft("prj-acme-shop"));
  }

  it("deletes the connection and the setup of a deleted workspace, and of no other", async () => {
    await connected(DELETED);
    await connected(KEPT);

    await ExecuteHooks(Hook.TENANT_DELETED, DELETED);
    await ExecuteHooks(Hook.TENANT_DELETED, DELETED);

    assert.equal(await stateOf(DELETED), undefined);
    assert.equal(await setups().read(DELETED), undefined);
    assert.equal(await stateOf(KEPT), "connected");
    assert.ok(await setups().read(KEPT));
  });

  const leavings: [string, () => Promise<void>][] = [
    [
      "is removed from the workspace",
      () =>
        announceChange({
          kind: "removed",
          userId: LEAVING.userId,
          isTenantOwner: true,
        }),
    ],
    [
      "is no longer an owner",
      () =>
        announceChange({
          kind: "ownership",
          userId: LEAVING.userId,
          isTenantOwner: false,
          previousIsTenantOwner: true,
        }),
    ],
    [
      "deletes their account",
      () =>
        ExecuteHooks(Hook.USER_DELETED, {
          userId: LEAVING.userId,
          email: "leaving@example.test",
          tenantIds: [LEFT],
          reason: "self",
        }),
    ],
  ];

  for (const [name, leave] of leavings) {
    it(`ends the pending sign-in of an owner who ${name}, so its code connects nothing`, async () => {
      await connect(LEFT);
      assert.equal(await stateOf(LEFT), "pending");

      await leave();
      cloud().decideDevice("approve");
      await sleep(MANY_POLLS_MS);

      assert.equal(await stateOf(LEFT), undefined);
    });
  }

  it("keeps the sign-in another owner started, and the connection the leaving owner made", async () => {
    await connected(KEPT);
    await actions.connect(LEFT, STAYING);

    await announceChange({
      kind: "removed",
      userId: LEAVING.userId,
      isTenantOwner: true,
    });

    assert.equal(await stateOf(LEFT), "pending");
    assert.equal(await stateOf(KEPT), "connected");
  });

  it("keeps the pending sign-in of an owner whose roles change or who gains ownership", async () => {
    await actions.connect(LEFT, LEAVING);

    await announceChange({
      kind: "roles",
      userId: LEAVING.userId,
      roleIds: ["role-editor"],
      previousRoleIds: [],
    });
    await announceChange({
      kind: "ownership",
      userId: LEAVING.userId,
      isTenantOwner: true,
      previousIsTenantOwner: false,
    });

    assert.equal(await stateOf(LEFT), "pending");
  });
});
