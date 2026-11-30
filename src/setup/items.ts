import type { DashboardOutcome } from "../dashboard/service";
import type { AppAddress, OpenOutcome } from "../environments/address";
import type { ApplyItem } from "./apply";
import type { EnvironmentLack } from "./lacks";
import type { VolumeOutcome } from "./volume";

/** A step of the rollout that works on one environment. */
export type StepName =
  | "app"
  | "storage"
  | "address"
  | "dashboard"
  | "resources"
  | "connection"
  | "variables"
  | "deploy";

/**
 * What applying the plan did about the volume the app keeps its files on:
 * for each environment, that its app got one or had one at `mountPath`, or
 * why it has none, `key` being the variable to point at one; or, once for
 * the project, that no `envOverrides` variable feeds the folder the files go
 * to, so the volume has nothing to point at it.
 */
export type StorageItem =
  | {
      step: "storage";
      name: string;
      outcome: "attached" | "existing";
      mountPath: string;
    }
  | {
      step: "storage";
      name: string;
      outcome: "not_on_plan" | "not_one_app";
      key: string | null;
    }
  | { step: "storage"; outcome: "no_variable" };

/**
 * What applying the plan did about the dashboard of the project: for each
 * environment, that its dashboard was created, opened or left as it is, on
 * `port`; or, once for the project, that none was created, its Dockerfile
 * exposing a port AntelopeJS Cloud runs no service on.
 */
export type DashboardItem =
  | {
      step: "dashboard";
      name: string;
      outcome: DashboardOutcome;
      port: number;
    }
  | { step: "dashboard"; outcome: "port_out_of_range"; port: number };

/**
 * What applying the plan did about the address of the app: for each
 * environment, that its app was opened to the internet on `port`, or why it
 * was left as it is; or, once for the project, why no environment was
 * opened, the config naming no usable port.
 */
export type AddressItem =
  | { step: "address"; name: string; outcome: "opened"; port: number }
  | {
      step: "address";
      name: string;
      outcome: Exclude<OpenOutcome, "opened">;
    }
  | { step: "address"; outcome: Exclude<AppAddress["kind"], "public"> };

/**
 * What applying the plan did about the app of an environment: it was created
 * there, it ran already, or the environment runs several, so none can be
 * told to be the app.
 */
type AppItem = {
  step: "app";
  name: string;
  outcome: "created" | "existing" | "not_one_app";
};

/** What applying the plan did about the databases of an environment. */
type ResourcesItem = {
  step: "resources";
  name: string;
  outcome: "created" | "existing";
};

/** What applying the plan did to connect the app of an environment to its databases. */
type ConnectionItem = {
  step: "connection";
  name: string;
  outcome: "connected" | "existing";
};

/** What applying the plan did about the variables AntelopeJS Cloud decides for an environment. */
type VariablesItem = {
  step: "variables";
  name: string;
  outcome: "set" | "existing";
};

/**
 * What applying the plan did to have AntelopeJS Cloud build an environment
 * whose services it never deployed: it was asked to build `commit`, which
 * `branch` holds on origin, `version` being the version tagged there (`started`);
 * it had a deployment already (`existing`); or it still lacks what it needs to
 * start, so nothing was asked (`not_ready`).
 */
type DeployItem =
  | {
      step: "deploy";
      name: string;
      outcome: "started";
      branch: string;
      commit: string;
      version: string | null;
    }
  | { step: "deploy"; name: string; outcome: "existing" | "not_ready" };

/**
 * A step AntelopeJS Cloud did not accept: the HTTP status and the error code
 * it answered, `null` where it sent none.
 */
export type FailedItem = {
  step: StepName;
  name: string;
  outcome: "failed";
  status: number | null;
  code: string | null;
};

/** A step left undone because the step it needs `after` failed. */
type SkippedItem = {
  step: StepName;
  name: string;
  outcome: "skipped";
  after: StepName;
};

/**
 * What the environment still lacks of what the plan puts in it once the
 * steps ran, when it lacks something that stops it, or that AntelopeJS Cloud
 * could not confirm what it holds, `status` and `code` being what it
 * answered, `null` where it sent none.
 */
type RemainingItem =
  | {
      step: "remaining";
      name: string;
      outcome: "lacks";
      lacks: readonly EnvironmentLack[];
    }
  | {
      step: "remaining";
      name: string;
      outcome: "unconfirmed";
      status: number | null;
      code: string | null;
    };

/**
 * What applying the plan did to an environment, to the address of its app or
 * to its dashboard.
 */
export type RolloutItem =
  | {
      step: "environment";
      name: string;
      outcome: "created" | "existing" | "not_on_plan";
    }
  | AddressItem
  | DashboardItem
  | StorageItem
  | AppItem
  | ResourcesItem
  | ConnectionItem
  | VariablesItem
  | DeployItem
  | FailedItem
  | SkippedItem
  | RemainingItem;

/** The item for an app's volume, or for why it has none. */
export function storageItemOf(
  name: string,
  outcome: VolumeOutcome,
  key: string | null,
): StorageItem {
  return outcome.kind === "attached" || outcome.kind === "existing"
    ? {
        step: "storage",
        name,
        outcome: outcome.kind,
        mountPath: outcome.mountPath,
      }
    : { step: "storage", name, outcome: outcome.kind, key };
}

/** The steps among `items` that failed, in order. */
export function failuresOf(items: readonly ApplyItem[]): FailedItem[] {
  return items.filter((item): item is FailedItem => item.outcome === "failed");
}

/** The items among `items` that tell what became of the app's volume. */
export function storageItemsOf(items: readonly ApplyItem[]): StorageItem[] {
  return items.filter(
    (item): item is StorageItem =>
      item.step === "storage" &&
      item.outcome !== "failed" &&
      item.outcome !== "skipped",
  );
}

/** The environments whose app the workspace's plan gave no volume, among `items`. */
export function volumeRefusedOn(items: readonly ApplyItem[]): string[] {
  return items.flatMap((item) =>
    item.step === "storage" && item.outcome === "not_on_plan"
      ? [item.name]
      : [],
  );
}
