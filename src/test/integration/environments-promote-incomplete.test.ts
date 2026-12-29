import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import {
  stagingToEmptyProduction,
  withManagedConnection,
} from "../helpers/managed";
import { postTo } from "../helpers/pages";
import { removeProjectConfig } from "../helpers/project";
import {
  gitState,
  originBranch,
  type TestRepository,
} from "../helpers/repository";

/** The one read of a plan, which AntelopeJS Cloud takes as a POST. */
const PLAN_READ = /\/resource-plan$/;

const refusalSchema = z.object({
  error: z.string(),
  message: z.string(),
  refusal: z.object({
    code: z.string(),
    environment: z.string(),
    lacks: z.array(z.string()),
    fix: z.object({ label: z.string(), to: z.string() }),
  }),
});

describe("Promotion of Staging's version to a Production of a managed project that cannot start", () => {
  const cloud = withMockCloud();
  withManagedConnection();
  let repository: TestRepository;

  beforeEach(async () => {
    repository = await stagingToEmptyProduction(cloud());
  });
  afterEach(removeProjectConfig);

  it("refuses before any write, names what Production lacks and points at First-run setup", async () => {
    const before = await gitState(repository);

    const refused = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(refused.status, 409);
    const { error, message, refusal } = refusalSchema.parse(
      await refused.json(),
    );
    assert.equal(error, "environment_incomplete");
    assert.match(
      message,
      /Production cannot start yet: it lacks its app and its MongoDB 8\.0\..*First-run setup/s,
    );
    assert.equal(refusal.code, "environment_incomplete");
    assert.equal(refusal.environment, "production");
    assert.deepEqual(refusal.lacks.slice(0, 2), ["its app", "its MongoDB 8.0"]);
    assert.equal(refusal.fix.label, "First-run setup");
    assert.deepEqual(await gitState(repository), before);
    assert.equal(await originBranch(repository.path, "env/production"), null);
    assert.deepEqual(
      cloud().requests.filter(
        (request) => !request.startsWith("GET ") && !PLAN_READ.test(request),
      ),
      [],
    );
  });

  it("promotes once First-run setup filled Production", async () => {
    const applied = await postTo("setup", "/apply");
    assert.equal(applied.status, 200);

    const promoted = await postTo(
      "environments",
      "/promote?environment=env-staging",
    );

    assert.equal(promoted.status, 202);
    assert.notEqual(
      await originBranch(repository.path, "env/production"),
      null,
    );
  });
});
