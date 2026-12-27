import assert from "node:assert/strict";
import { z } from "zod";
import { withMockCloud } from "../helpers/connection";
import {
  connectProject,
  deploymentPath,
  read,
  readAs,
} from "../helpers/deployments";
import { englishText } from "../helpers/locale";

const messageSchema = z.object({ message: z.string() });

/** The failed build of the default story: `dep-preview-3` stopped at its build. */
const FAILED = "dep-preview-3";
const FAILED_BUILD = `build-${FAILED}`;
/** A deployment of the default story whose build passed and whose health check failed. */
const BUILT = "dep-production-4";
const SHOWN_LINES = 300;
const LONGEST_LINE = 2000;

const answerSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("lines"),
    truncated: z.boolean(),
    lines: z.array(
      z.object({
        at: z.string(),
        level: z.string(),
        message: z.string(),
        instance: z.string().nullable(),
      }),
    ),
  }),
  z.object({ state: z.enum(["none", "gone", "unreachable"]) }),
]);

type Answer = z.infer<typeof answerSchema>;

function buildLog(id: string): Promise<Answer> {
  return readAs(deploymentPath(id, "/build-log"), answerSchema);
}

function shown(answer: Answer): string[] {
  if (answer.state !== "lines") return [];
  return answer.lines.map(({ level, message }) => `${level} ${message}`);
}

describe("Deployment page, the log of a failed build", () => {
  const cloud = withMockCloud();

  it("answers the end of the failed build's log, the line naming the recipe first, in the order written, from one bounded read", async () => {
    await connectProject(cloud());
    cloud().deployments.buildLogs.write(FAILED_BUILD, [
      {
        level: "info",
        message: "Lockfile is up to date, resolution step is skipped",
      },
      { level: "error", message: "ERR_PNPM_OUTDATED_LOCKFILE" },
    ]);

    const answer = await buildLog(FAILED);

    assert.deepEqual(shown(answer), [
      "info Build recipe: AntelopeJS · Node.js 24 (.nvmrc) · pnpm",
      "info Lockfile is up to date, resolution step is skipped",
      "error ERR_PNPM_OUTDATED_LOCKFILE",
    ]);
    assert.equal(answer.state === "lines" && answer.truncated, false);
    assert.deepEqual(cloud().deployments.buildLogs.reads, [
      { buildId: FAILED_BUILD, limit: SHOWN_LINES, follow: false },
    ]);
  });

  it("keeps the newest 300 lines of a longer log, says older ones exist, and cuts a line longer than 2000 characters", async () => {
    await connectProject(cloud());
    const long = "x".repeat(LONGEST_LINE + 500);
    cloud().deployments.buildLogs.write(FAILED_BUILD, [
      ...Array.from({ length: SHOWN_LINES + 20 }, (_, index) => ({
        level: "info",
        message: `step ${index + 1}`,
      })),
      { level: "error", message: long },
    ]);

    const answer = await buildLog(FAILED);
    const lines = shown(answer);

    assert.equal(lines.length, SHOWN_LINES + 1);
    assert.equal(lines[1], "info step 22");
    assert.equal(lines[lines.length - 1], `error ${"x".repeat(LONGEST_LINE)}…`);
    assert.equal(answer.state === "lines" && answer.truncated, true);
  });

  it("reads nothing from the Cloud's build logs for a deployment whose build passed", async () => {
    await connectProject(cloud());

    const answer = await buildLog(BUILT);

    assert.deepEqual(answer, { state: "none" });
    assert.deepEqual(cloud().deployments.buildLogs.reads, []);
  });

  it("says the log is gone once the Cloud no longer knows the build", async () => {
    await connectProject(cloud());
    cloud().deployments.buildLogs.forget(FAILED_BUILD);

    assert.deepEqual(await buildLog(FAILED), { state: "gone" });
  });

  it("says the Cloud gave no usable answer when it ends the log stream with an error", async () => {
    await connectProject(cloud());
    cloud().deployments.buildLogs.write(FAILED_BUILD, [
      { level: "info", message: "kept" },
    ]);
    cloud().deployments.dropStreams(true);

    assert.deepEqual(await buildLog(FAILED), { state: "unreachable" });
  });

  it("asks to sign in again once the sign-in is revoked, instead of blaming the Cloud", async () => {
    await connectProject(cloud());
    cloud().revokeTokens();

    const { status, body } = await read(deploymentPath(FAILED, "/build-log"));

    assert.deepEqual(
      [status, englishText(messageSchema.parse(body).message)],
      [409, "AntelopeJS Cloud refused the stored sign-in. Sign in again."],
    );
  });

  it("answers 404 for a deployment the project never ran, without a Cloud log read", async () => {
    await connectProject(cloud());

    const { status, body } = await read(
      deploymentPath("dep-nope", "/build-log"),
    );

    assert.deepEqual(
      [status, englishText(messageSchema.parse(body).message)],
      [404, "This project ran no such deployment."],
    );
    assert.deepEqual(cloud().deployments.buildLogs.reads, []);
  });
});
