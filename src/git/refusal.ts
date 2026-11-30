/** Why the project cannot be published now. */
export type Refusal =
  | { readonly code: "not_a_repository"; readonly message: string }
  | { readonly code: "no_origin"; readonly message: string }
  | { readonly code: "detached_head"; readonly message: string }
  | {
      readonly code: "on_environment_branch";
      readonly message: string;
      readonly branch: string;
    }
  | { readonly code: "nothing_to_publish"; readonly message: string }
  | { readonly code: "publish_running"; readonly message: string }
  | { readonly code: "promotion_running"; readonly message: string }
  | { readonly code: "no_publish_target"; readonly message: string }
  | {
      readonly code: "environment_incomplete";
      readonly message: string;
      /** The environment that cannot start. */
      readonly environment: string;
      /** What it lacks, each in a few words. */
      readonly lacks: readonly string[];
      /** The page that fills it. */
      readonly fix: { readonly label: string; readonly to: string };
    }
  | {
      readonly code: "invalid_input";
      readonly message: string;
      readonly field: string;
    };

/** The repository folder is not the root of a git work tree. */
export function notARepository(path: string, reason: string): Refusal {
  return {
    code: "not_a_repository",
    message: `${path} is not the root of a git repository: ${reason}`,
  };
}

/** The repository has no `origin` remote, or origin did not answer. */
export function noOrigin(message: string): Refusal {
  return { code: "no_origin", message };
}

/** HEAD points at a commit, not at a branch. */
export function detachedHead(): Refusal {
  return {
    code: "detached_head",
    message:
      "HEAD is detached. Check out the branch you work on before you publish.",
  };
}

/** HEAD is an environment branch, which only the publish moves. */
export function onEnvironmentBranch(branch: string): Refusal {
  return {
    code: "on_environment_branch",
    message: `HEAD is ${branch}, an environment branch. Check out the branch you work on before you publish.`,
    branch,
  };
}

/** The working copy and HEAD are the latest version already. */
export function nothingToPublish(): Refusal {
  return {
    code: "nothing_to_publish",
    message: "Everything is published: the working copy is the latest version.",
  };
}

/** Another publish of this process has not finished. */
export function publishRunning(): Refusal {
  return {
    code: "publish_running",
    message: "A publish is running. Wait for it to finish.",
  };
}

/** A promotion of this process is moving an environment branch. */
export function promotionRunning(): Refusal {
  return {
    code: "promotion_running",
    message:
      "A promotion is moving an environment branch. Wait for it to finish, then publish again.",
  };
}

/** No environment of the linked project is deployed by a pushed branch. */
export function noPublishTarget(): Refusal {
  return {
    code: "no_publish_target",
    message:
      "No environment of this project builds an env/ branch, so a publish would deploy nothing. Create one on the Environments page.",
  };
}

/** A field of the publish request is missing or out of bounds. */
export function invalidInput(field: string, message: string): Refusal {
  return { code: "invalid_input", message, field };
}

/**
 * The environment a publish would deploy to lacks a service, a database or a
 * variable it needs, so what the push builds would crash or answer nothing.
 * The refusal names each lack and the page that creates them.
 */
export function environmentIncomplete(
  environment: string,
  message: string,
  lacks: readonly string[],
  fix: { readonly label: string; readonly to: string },
): Refusal {
  return { code: "environment_incomplete", message, environment, lacks, fix };
}
