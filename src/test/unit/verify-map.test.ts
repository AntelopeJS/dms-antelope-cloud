import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";

const REPOSITORY = join(__dirname, "..", "..", "..");
const DMS_CONTROL = join(
  dirname(require.resolve("@antelopejs/dms/package.json")),
  "bin",
  "dms-control.mjs",
);

describe("the verify skill's feature map", () => {
  it("covers every user-facing file, describes every journey in its feature file, and names only files that exist, as dms-control map checks", () => {
    const map = spawnSync(process.execPath, [DMS_CONTROL, "map"], {
      cwd: REPOSITORY,
      encoding: "utf8",
    });

    assert.equal(map.stdout + map.stderr, "");
    assert.equal(map.status, 0);
  });
});
