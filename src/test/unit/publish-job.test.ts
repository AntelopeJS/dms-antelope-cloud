import assert from "node:assert/strict";
import {
  type PublishJob,
  reduceJob,
  STEP_ORDER,
  startJob,
} from "../../git/publish-job";

const AT = "2026-11-10T10:00:00.000Z";
const LABELS = {
  commit: { title: "Commit 1 file", detail: "on develop" },
  tag: { title: "Tag release/v1", detail: "annotated · Version 1" },
  move: { title: "Move env/preview", detail: "to the new commit" },
  push: { title: "Push to origin", detail: "tag + 2 branches" },
};

function newJob(): PublishJob {
  return startJob(
    "job-1",
    { number: 1, tag: "release/v1", name: "Version 1" },
    "preview",
    LABELS,
    AT,
  );
}

function finish(
  job: PublishJob,
  step: (typeof STEP_ORDER)[number],
): PublishJob {
  const started = reduceJob(job, { type: "started", step });
  return reduceJob(started, {
    type: "finished",
    step,
    state: "done",
    detail: "done",
    log: `$ git ${step}`,
    at: AT,
  });
}

describe("publish job", () => {
  it("succeeds once its four steps ended, in order", () => {
    const job = STEP_ORDER.reduce(finish, newJob());

    assert.equal(job.status, "succeeded");
    assert.equal(job.finishedAt, AT);
  });

  it("stays running until its last step ends", () => {
    const job = STEP_ORDER.slice(0, 3).reduce(finish, newJob());

    assert.equal(job.status, "running");
    assert.equal(job.finishedAt, null);
  });

  it("names its commit only once the commit step ended", () => {
    const sha = "4be81a2".padEnd(40, "0");
    const committing = reduceJob(newJob(), { type: "started", step: "commit" });

    const named = reduceJob(finish(newJob(), "commit"), {
      type: "committed",
      commit: sha,
    });

    assert.equal(newJob().commit, null);
    assert.equal(named.commit, sha);
    assert.throws(() =>
      reduceJob(committing, { type: "committed", commit: sha }),
    );
    assert.throws(() => reduceJob(named, { type: "committed", commit: sha }));
  });

  it("refuses to start a step before the ones before it ended", () => {
    assert.throws(() => reduceJob(newJob(), { type: "started", step: "tag" }));
  });

  it("fails at the failing step and leaves the steps after it to do", () => {
    const tagging = reduceJob(finish(newJob(), "commit"), {
      type: "started",
      step: "tag",
    });

    const job = reduceJob(tagging, {
      type: "failed",
      step: "tag",
      message: "release/v1 already exists",
      log: "$ git tag",
      origin: [],
      at: AT,
    });

    assert.equal(job.status, "failed");
    assert.deepEqual(
      job.steps.map(({ state }) => state),
      ["done", "failed", "todo", "todo"],
    );
    assert.deepEqual(job.failure, {
      step: "tag",
      message: "release/v1 already exists",
      origin: [],
    });
    assert.throws(() => reduceJob(job, { type: "started", step: "move" }));
  });
});
