import { runGit } from "./command";
import { PUSH_TIMEOUT_MS } from "./publish-steps";
import {
  branchRef,
  type CommitId,
  commitId,
  type EnvironmentName,
  environmentBranch,
  pushArguments,
} from "./refs";
import {
  forgetOrigin,
  originObject,
  readOrigin,
  readWorkTree,
} from "./repository";
import { isPublishing } from "./write-lock";

/** Why a promotion did not move an environment branch on origin. */
type BranchMoveRefusal =
  | "publish_running"
  | "not_a_repository"
  | "no_origin"
  | "commit_not_local"
  | "push_refused";

/**
 * What a promotion did to origin's branch of the environment it goes to: it
 * pushed the commit, found origin holding it already (`held`), or did not
 * move the branch (`refused`).
 */
export type BranchMove =
  | { readonly kind: "pushed" | "held" }
  | { readonly kind: "refused"; readonly refusal: BranchMoveRefusal };

function refused(refusal: BranchMoveRefusal): BranchMove {
  return { kind: "refused", refusal };
}

/**
 * Points origin's branch of `environment` at `commit`, which AntelopeJS Cloud
 * then deploys: pushes the commit while origin still holds what it held when
 * read, and leaves the local branch where it is. A branch origin holds at
 * `commit` already is not pushed again. Nothing moves while a publish runs:
 * call it in a promotion's turn, during which no publish begins.
 */
export async function moveEnvironmentBranch(
  path: string,
  environment: EnvironmentName,
  commit: CommitId,
): Promise<BranchMove> {
  if (isPublishing()) return refused("publish_running");
  const read = await readWorkTree(path);
  if (read.kind === "refused") return refused("not_a_repository");
  const branch = environmentBranch(environment);
  const ref = branchRef(branch);
  const origin = await readOrigin(path, [ref]);
  if (origin.kind !== "reachable") return refused("no_origin");
  const lease = originObject(origin, ref) ?? null;
  if (lease === commit) return { kind: "held" };
  const local = await runGit(path, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${commit}^{commit}`,
  ]);
  const resolved = commitId(local.stdout.trim());
  if (local.exitCode !== 0 || !resolved) return refused("commit_not_local");
  const push = await runGit(
    path,
    pushArguments([
      { kind: "environment", environment, lease, commit: resolved },
    ]),
    { timeoutMs: PUSH_TIMEOUT_MS },
  );
  forgetOrigin(path);
  return push.exitCode === 0 ? { kind: "pushed" } : refused("push_refused");
}
