import assert from "node:assert/strict";
import logEvents, {
  type Log,
} from "@antelopejs/interface-core/logging/listener";
import { Logging } from "@antelopejs/interface-core/logging";
import { type CloudCallLog, logCloudCall } from "../../log";

const LEVELS = new Map<number, string>([
  [Logging.Level.DEBUG, "debug"],
  [Logging.Level.INFO, "info"],
  [Logging.Level.WARN, "warn"],
]);

function levelOf(call: CloudCallLog): string | undefined {
  const logs: Log[] = [];
  const keep = (log: Log): void => {
    if (log.channel === "antelope-cloud") logs.push(log);
  };
  logEvents.register(keep);
  try {
    logCloudCall(call);
  } finally {
    logEvents.unregister(keep);
  }
  return LEVELS.get(logs[0]?.levelId ?? -1);
}

const PROJECT = "/api/cloud/projects/prj-acme-shop/environments/env-production";

const CASES: [string, CloudCallLog, string][] = [
  [
    "a read that succeeded",
    { method: "GET", path: `${PROJECT}/variables`, status: 200, code: null },
    "debug",
  ],
  [
    "the plan of the databases, a POST that only reads",
    {
      method: "POST",
      path: `${PROJECT}/resource-plan`,
      status: 200,
      code: null,
    },
    "debug",
  ],
  [
    "a write",
    { method: "POST", path: `${PROJECT}/services`, status: 200, code: null },
    "info",
  ],
  [
    "the apply of the databases, which writes",
    {
      method: "POST",
      path: `${PROJECT}/resource-plan/apply`,
      status: 200,
      code: null,
    },
    "info",
  ],
  [
    "a refusal",
    {
      method: "POST",
      path: `${PROJECT}/promotion`,
      status: 409,
      code: "cloud.errors.promotion.no_target_services",
    },
    "warn",
  ],
  [
    "a read that was refused",
    { method: "GET", path: `${PROJECT}/variables`, status: 403, code: null },
    "warn",
  ],
  [
    "a call nobody answered",
    { method: "GET", path: `${PROJECT}/variables`, status: null, code: null },
    "warn",
  ],
  [
    "the poll of a sign-in nobody approved yet",
    {
      method: "POST",
      path: "/api/cloud/cli/token",
      status: 400,
      code: "authorization_pending",
    },
    "debug",
  ],
  [
    "the poll of a sign-in nobody approved yet, below the path of apiUrl",
    {
      method: "POST",
      path: "/cloud/api/cloud/cli/token",
      status: 400,
      code: "authorization_pending",
    },
    "debug",
  ],
  [
    "the poll of a sign-in AntelopeJS Cloud asks to slow down",
    {
      method: "POST",
      path: "/api/cloud/cli/token",
      status: 429,
      code: "slow_down",
    },
    "debug",
  ],
  [
    "the poll of a sign-in somebody denied",
    {
      method: "POST",
      path: "/api/cloud/cli/token",
      status: 400,
      code: "access_denied",
    },
    "warn",
  ],
];

describe("Level of the log line of a call of the Cloud API", () => {
  for (const [name, call, level] of CASES) {
    it(`logs ${name} as ${level}`, () => {
      assert.equal(levelOf(call), level);
    });
  }
});
