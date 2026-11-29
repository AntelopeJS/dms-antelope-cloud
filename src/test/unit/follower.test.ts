import assert from "node:assert/strict";
import type {
  EnvironmentDeployment,
  EnvironmentDetail,
} from "@antelopejs/cloud-sdk";
import type { CloudRead } from "../../connection/cloud";
import { followNext } from "../../environments/follower";
import { deployed, environment } from "../helpers/environments";

const PROMOTED = "5".repeat(40);
const OLD = "2".repeat(40);
const NOW = 1_000_000;
const PROMOTION = { commit: PROMOTED, deadline: NOW + 1 };
const SERVING_OLD = deployed(2, OLD);

function deploying(
  status: EnvironmentDeployment["status"],
  commit = PROMOTED,
): EnvironmentDeployment {
  return { ...deployed(11, commit), status };
}

function production(
  overrides: Partial<EnvironmentDetail>,
): CloudRead<EnvironmentDetail> {
  return { kind: "ok", value: environment("production", overrides) };
}

const CASES: [string, CloudRead<EnvironmentDetail>, number, string][] = [
  [
    "before the cloud creates the deployment",
    production({ serving: SERVING_OLD, target: SERVING_OLD }),
    NOW,
    "follow",
  ],
  [
    "while the promoted commit builds",
    production({ serving: SERVING_OLD, target: deploying("building") }),
    NOW,
    "follow",
  ],
  [
    "once the environment serves the promoted commit",
    production({
      serving: deployed(11, PROMOTED),
      target: deployed(11, PROMOTED),
    }),
    NOW,
    "stop",
  ],
  [
    "once the build of the promoted commit failed",
    production({ serving: SERVING_OLD, target: deploying("failed") }),
    NOW,
    "stop",
  ],
  [
    "once the build of the promoted commit was cancelled",
    production({ serving: SERVING_OLD, target: deploying("cancelled") }),
    NOW,
    "stop",
  ],
  [
    "while the failed build is of another commit",
    production({ serving: SERVING_OLD, target: deploying("failed", OLD) }),
    NOW,
    "follow",
  ],
  [
    "past its deadline, the build still running",
    production({ serving: SERVING_OLD, target: deploying("building") }),
    PROMOTION.deadline,
    "stop",
  ],
  [
    "while AntelopeJS Cloud does not answer",
    { kind: "unreachable" },
    NOW,
    "follow",
  ],
  [
    "past its deadline, AntelopeJS Cloud not answering",
    { kind: "unreachable" },
    PROMOTION.deadline,
    "stop",
  ],
  [
    "once AntelopeJS Cloud refuses the token",
    { kind: "revoked", managed: false },
    NOW,
    "stop",
  ],
  [
    "once AntelopeJS Cloud no longer knows the environment",
    { kind: "missing" },
    NOW,
    "stop",
  ],
];

describe("promotion follower", () => {
  for (const [when, read, now, next] of CASES) {
    it(`${next === "stop" ? "stops" : "keeps reading"} ${when}`, () => {
      assert.equal(followNext(read, PROMOTION, now), next);
    });
  }
});
