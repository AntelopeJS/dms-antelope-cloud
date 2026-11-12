import type { MockRequest, MockState, Reply } from "./mock-cloud-api";
import type { SignedInRoute } from "./mock-cloud-deployment-routes";
import { type MockLogLine } from "./mock-cloud-deployments";
import type { MockEvent } from "./mock-cloud-feed";

/** What the mock remembers of build logs. */
export interface BuildLogState {
  /** Build id → the lines its log holds, oldest first. */
  lines: Map<string, MockLogLine[]>;
  /** Builds whose log the Cloud no longer serves: a read answers 404. */
  gone: Set<string>;
  /** Every read asked of a build the mock knows, answered or not. */
  reads: { buildId: string; limit: number | null; follow: boolean }[];
}

/**
 * In-process control of the build logs, `MockCloud.deployments.buildLogs`. A build is
 * `build-<deployment id>`, as the deployment detail names it.
 */
export interface MockBuildLogs {
  /** Replaces the lines a build's log holds. */
  write(
    buildId: string,
    lines: readonly { level: string; message: string }[],
  ): void;
  /** Makes the Cloud forget a build's log, as it does once its service is removed. */
  forget(buildId: string): void;
  readonly reads: readonly {
    buildId: string;
    limit: number | null;
    follow: boolean;
  }[];
}

const NOT_FOUND: Reply = {
  status: 404,
  body: { error: "cloud.errors.builds.not_found" },
};
const BUILD_PREFIX = "build-";
const BUILD_STARTED_AT = "2026-01-01T00:00:00.000Z";
const RECIPE_LINE = "Build recipe: AntelopeJS · Node.js 24 (.nvmrc) · pnpm";

/** A mock that holds no build log yet. */
export function createBuildLogState(): BuildLogState {
  return { lines: new Map(), gone: new Set(), reads: [] };
}

/** The in-process controls of a mock's build logs. */
export function buildLogControls(state: MockState): MockBuildLogs {
  return {
    write(buildId, lines) {
      state.deployments.buildLogs.lines.set(
        buildId,
        lines.map(({ level, message }, index) => ({
          at: new Date(Date.parse(BUILD_STARTED_AT) + index).toISOString(),
          level,
          message,
          instance: `${buildId}-pod`,
        })),
      );
    },
    forget(buildId) {
      state.deployments.buildLogs.gone.add(buildId);
    },
    get reads() {
      return [...state.deployments.buildLogs.reads];
    },
  };
}

function isKnownBuild(state: MockState, buildId: string): boolean {
  return (
    buildId.startsWith(BUILD_PREFIX) &&
    state.deployments.deployments.some(
      ({ id }) => id === buildId.slice(BUILD_PREFIX.length),
    )
  );
}

/**
 * A bounded read as the Cloud serves it: the line naming the recipe, with
 * an empty id, then the newest `limit` lines oldest first, then `end`.
 */
function* tailEvents(
  lines: readonly MockLogLine[],
  limit: number | null,
): Iterable<MockEvent> {
  yield {
    event: "log",
    id: "",
    data: {
      at: BUILD_STARTED_AT,
      level: "info",
      message: RECIPE_LINE,
      instance: null,
    },
  };
  const first = limit === null ? 0 : Math.max(lines.length - limit, 0);
  for (const [index, line] of lines.entries()) {
    if (index >= first) {
      yield { event: "log", id: String(index + 1), data: line };
    }
  }
  yield { event: "end", data: {} };
}

async function* streamed(
  events: Iterable<MockEvent>,
): AsyncIterable<MockEvent> {
  yield* events;
}

function buildLog(
  state: MockState,
  buildId: string,
  request: MockRequest,
): Reply {
  const { buildLogs } = state.deployments;
  if (!isKnownBuild(state, buildId) || buildLogs.gone.has(buildId)) {
    return NOT_FOUND;
  }
  const limit = request.query.get("limit");
  buildLogs.reads.push({
    buildId,
    limit: limit === null ? null : Number(limit),
    follow: request.query.get("follow") === "true",
  });
  if (state.deployments.logOutage) {
    return {
      status: 200,
      events: () =>
        streamed([{ event: "error", data: { code: "infra_unavailable" } }]),
    };
  }
  return {
    status: 200,
    events: () =>
      streamed(
        tailEvents(
          buildLogs.lines.get(buildId) ?? [],
          limit === null ? null : Number(limit),
        ),
      ),
  };
}

/** The Cloud API route of a build's log. */
export const BUILD_LOG_ROUTES: SignedInRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/builds\/([^/]+)\/logs$/,
    answer: (state, request, [buildId]) => buildLog(state, buildId, request),
  },
];
