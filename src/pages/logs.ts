import type { PassThrough } from "node:stream";
import {
  Context,
  Get,
  HTTPResult,
  Parameter,
  type QueryValue,
  type RequestContext,
  WriteStream,
} from "@antelopejs/interface-api";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { readCloud } from "../connection/cloud";
import { readOwnerAccess, whileAllowed } from "../logs/access";
import { relayLogs, startHealthRead } from "../logs/relay";
import { navigationEntry } from "./navigation";
import { queryText } from "./query";
import { modulePageSlug } from "./slugs";
import {
  type ProjectGate,
  projectAccess,
  projectGuard,
  readProjectGate,
  refuseRead,
  requireProject,
} from "./project-guard";

/** The routes of the Logs page, relative to it. */
export const LOGS_ROUTES = {
  gate: "/gate",
  sources: "/sources",
  stream: "/stream",
} as const;

/** What the log viewer may stream: each environment of the project and its services, in API order. */
export interface LogSources {
  readonly environments: readonly {
    readonly id: string;
    readonly name: string;
    readonly services: readonly {
      readonly id: string;
      readonly name: string;
    }[];
  }[];
}

const HTTP_NOT_FOUND = 404;
/** How often the access of the reader of an open log stream is checked. */
const ACCESS_CHECK_MS = 15_000;
const NO_SOURCES: LogSources = { environments: [] };

function route(path: string): string {
  return pageRoutePath(modulePageSlug("logs"), path);
}

/**
 * What each environment's app prints, streamed live from AntelopeJS Cloud,
 * one service at a time. The browser reaches the Cloud through this page's
 * stream route only: it never holds the workspace's token.
 */
@RegisterPage()
export class LogsPage extends PageController("logs", navigationEntry("logs")) {
  static logs = projectGuard(route(LOGS_ROUTES.gate)).child(
    "viewer",
    CustomComponent("AntelopeCloudLogViewer")
      .options({
        sourcesUrl: route(LOGS_ROUTES.sources),
        streamUrl: route(LOGS_ROUTES.stream),
      })
      .meta({
        name: "$dms_antelope_cloud.log_viewer.name",
        description: "$dms_antelope_cloud.log_viewer.description",
        icon: "i-ph-terminal-window",
      }),
  );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  @Get(LOGS_ROUTES.gate)
  async gate(): Promise<ProjectGate> {
    return readProjectGate(this.tenantId);
  }

  @Get(LOGS_ROUTES.sources)
  async sources(): Promise<LogSources> {
    const access = await projectAccess(this.tenantId);
    if (!access) return NO_SOURCES;
    const project = await readCloud(access.connection, (api) =>
      api.readProject(access.projectId),
    );
    if (project.kind !== "ok") throw refuseRead(project);
    return {
      environments: project.value.environments.map(
        ({ id, name, services }) => ({
          id,
          name,
          services: services.map((service) => ({
            id: service.id,
            name: service.name,
          })),
        }),
      ),
    };
  }

  /**
   * `GET /stream?environment=<id>&service=<id>&after=<cursor>` as
   * server-sent events, `after` the id of the last line the browser
   * received. The cursor rides in the query: the DMS dashboard server drops
   * a `Last-Event-ID` header on its way here. A service the project does not
   * run answers 404 before any frame and before any Cloud log read. The
   * environment's health is read beside that check, and used once it passed.
   * The open stream ends once its reader's session or owner role is gone.
   */
  @Get(LOGS_ROUTES.stream)
  async stream(
    @Parameter("environment", "query") environmentId: QueryValue,
    @Parameter("service", "query") serviceId: QueryValue,
    @Parameter("after", "query") after: QueryValue,
    @Context() context: RequestContext,
    @WriteStream("text/event-stream") out: PassThrough,
  ): Promise<void> {
    const closed = new AbortController();
    context.rawResponse.once("close", () => closed.abort());
    if (context.rawResponse.closed) closed.abort();
    const access = await requireProject(this.tenantId);
    const namedEnvironment = queryText(environmentId);
    const health =
      namedEnvironment === undefined
        ? undefined
        : startHealthRead(
            access.connection,
            access.projectId,
            namedEnvironment,
          );
    const project = await readCloud(access.connection, (api) =>
      api.readProject(access.projectId),
    );
    if (project.kind !== "ok") throw refuseRead(project);
    const environment = project.value.environments.find(
      ({ id }) => id === namedEnvironment,
    );
    const service = environment?.services.find(({ id }) => id === serviceId);
    if (closed.signal.aborted) {
      out.end();
      return;
    }
    if (!service || !health) {
      throw new HTTPResult(HTTP_NOT_FOUND, {
        message: "$dms_antelope_cloud.errors.service_not_found",
      });
    }
    context.response.addHeader("Cache-Control", "no-cache");
    context.response.addHeader("X-Accel-Buffering", "no");
    void relayLogs({
      connection: access.connection,
      serviceId: service.id,
      health,
      after: queryText(after),
      out,
      closed: whileAllowed(
        closed.signal,
        () => readOwnerAccess(context),
        ACCESS_CHECK_MS,
      ),
    });
  }
}
