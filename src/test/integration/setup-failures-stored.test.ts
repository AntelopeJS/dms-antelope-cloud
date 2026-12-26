import assert from "node:assert/strict";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import {
  bannerSchema,
  withEmptyProduction,
} from "../helpers/managed-production";
import { insertModuleDocument } from "../helpers/mongo";
import { readRoute } from "../helpers/pages";
import { MOCK_MANAGED_PROJECT_ID as PROJECT } from "../mock-cloud-managed";

interface StoredFailureRow {
  readonly step: string;
  readonly name: string;
  readonly status: number | null;
  readonly code: string | null;
}

/** A setup an earlier version of the module stored, applied to the managed project, with these failures. */
function storedSetup(failures: readonly StoredFailureRow[]) {
  return {
    _id: DEFAULT_TENANT_ID,
    project: { kind: "existing", projectId: PROJECT },
    environments: [],
    applied: { at: new Date("2026-11-29T10:00:00Z"), projectId: PROJECT },
    notOnPlan: [],
    creationKey: null,
    repositoryNotVisible: false,
    failures,
  };
}

describe("First-run setup that stored a step AntelopeJS Cloud did not accept", () => {
  withEmptyProduction();

  it("keeps a status or an error code AntelopeJS Cloud did not send as none, and reads the rows an earlier version stored with 0 and an empty code", async () => {
    await insertModuleDocument(
      "setups",
      storedSetup([
        { step: "deploy", name: "production", status: 503, code: null },
        { step: "app", name: "production", status: 0, code: "" },
      ]),
    );

    const banner = await readRoute("setup", "/step", bannerSchema);

    assert.equal(banner?.title, "Applied, but not everything is in place");
    assert.match(
      banner?.description ?? "",
      /Production: asking for its first build failed, AntelopeJS Cloud answered 503\. Production: creating the app failed, AntelopeJS Cloud answered no answer\./,
    );
  });
});
