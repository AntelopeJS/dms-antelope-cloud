import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { readSummary } from "../helpers/publishing";
import {
  commitAll,
  git,
  newRepository,
  tagRelease,
  writeFiles,
} from "../helpers/repository";

const TIMEOUT_MS = 20_000;

const budgetsSchema = z.object({
  changesSummary: z.object({ gitProcesses: z.number() }),
});

describe("Git processes of the summary every open tab polls", function () {
  this.timeout(TIMEOUT_MS);

  let traces: string;

  beforeEach(async () => {
    traces = await mkdtemp(join(tmpdir(), "antelope-cloud-traces-"));
  });

  afterEach(async () => {
    delete process.env.GIT_TRACE2_EVENT;
    await rm(traces, { recursive: true, force: true });
  });

  it("stay within their budget once origin is listed", async () => {
    const { changesSummary } = budgetsSchema.parse(
      JSON.parse(await readFile("guardrails.budgets.json", "utf8")),
    );
    const { path } = await newRepository();
    await writeFiles(path, { "a.txt": "a\n" });
    await commitAll(path, "Start");
    await tagRelease(path, 1);
    await git(path, "push", "--quiet", "origin", "release/v1");
    await writeFiles(path, { "a.txt": "b\n" });
    await readSummary();

    process.env.GIT_TRACE2_EVENT = traces;
    const { files } = await readSummary();
    const processes = await readdir(traces);

    assert.equal(files.length, 1);
    assert.ok(processes.length > 0, "git wrote no trace");
    assert.ok(
      processes.length <= changesSummary.gitProcesses,
      `${processes.length} git processes, over ${changesSummary.gitProcesses}`,
    );
  });
});
