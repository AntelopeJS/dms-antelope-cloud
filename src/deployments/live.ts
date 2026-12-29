import type { NullPrototype } from "../null-prototype";
import { missingProjectText } from "../connection/missing";
import { webUrl } from "../web-url";
import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { environmentLabel } from "../environments/pipeline";
import { type CloudGap, type ReleaseLookup, servedName } from "./cloud-steps";

/** How an environment stands on the Cloud, as the dashboard widget shows it. */
type LiveState =
  | "live"
  | "building"
  | "sleeping"
  | "failed"
  | "waiting"
  | "unknown";

/** One environment of the project and what it serves. */
interface EnvironmentLive {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** `v15`, `#4` when no git version is its commit, `null` when it serves nothing. */
  readonly version: string | null;
  readonly state: LiveState;
  readonly url: string | null;
  readonly logsUrl: string;
}

/** What the dashboard widget's route answers. */
export type EnvironmentsLive =
  | { readonly state: "unavailable"; readonly message: string }
  | {
      readonly state: "ok";
      readonly environments: readonly EnvironmentLive[];
    };

const LIVE_STATES: ReadonlyMap<string, LiveState> = new Map([
  ["live", "live"],
  ["build", "building"],
  ["sleep", "sleeping"],
  ["failed", "failed"],
  ["waiting", "waiting"],
]);

const UNAVAILABLE: NullPrototype<Readonly<Record<CloudGap, EnvironmentsLive>>> =
  {
    __proto__: null,
    not_connected: {
      state: "unavailable",
      message:
        "Connect this DMS to an AntelopeJS Cloud project to see what each environment serves.",
    },
    no_project: {
      state: "unavailable",
      get message() {
        return missingProjectText(
          "The AntelopeJS Cloud project this DMS publishes no longer exists. Choose another project on the Connection page.",
        );
      },
    },
    forbidden: {
      state: "unavailable",
      message:
        "AntelopeJS Cloud does not allow this token to read what each environment serves.",
    },
    unreachable: {
      state: "unavailable",
      message:
        "AntelopeJS Cloud did not answer. What each environment serves shows again once it does.",
    },
  };

/** Why the widget has no environment to show. */
export function environmentsUnavailable(reason: CloudGap): EnvironmentsLive {
  return UNAVAILABLE[reason];
}

/** Each environment of the project, with the version it serves and its state. */
export function environmentsLive(
  environments: readonly EnvironmentDetail[],
  releaseOf: ReleaseLookup,
  logsUrl: (environmentId: string) => string,
): EnvironmentsLive {
  return {
    state: "ok",
    environments: environments.map((environment) => ({
      id: environment.id,
      name: environment.name,
      label: environmentLabel(environment.name),
      version: environment.serving
        ? servedName(environment.serving, releaseOf)
        : null,
      state: LIVE_STATES.get(environment.state) ?? "unknown",
      url: webUrl(environment.url),
      logsUrl: logsUrl(environment.id),
    })),
  };
}
