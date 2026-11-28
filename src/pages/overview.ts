import { Get } from "@antelopejs/interface-api";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { Guard } from "@antelopejs/interface-dms/base/guard";
import {
  KeyValueList,
  type KeyValueListItem,
} from "@antelopejs/interface-dms/base/key-value-list";
import { Section } from "@antelopejs/interface-dms/base/section";
import {
  StatGroup,
  type StatGroupItem,
} from "@antelopejs/interface-dms/base/stat-group";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import { PROJECT_TOPICS } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import {
  type GuardAnswer,
  NO_GITHUB_REMOTE,
  type RemoteAnswer,
  remoteAnswer,
  repositoryItems,
} from "../connection/content";
import { readConnection, type CurrentConnection } from "../connection/current";
import { readPublishedRepository } from "../connection/repository";
import { toView } from "../connection/view";
import { readEnvironments } from "../environments/actions";
import { projectReadiness, type ReadyAnswer } from "../environments/content";
import {
  OVERVIEW_ROUTES,
  oneEnvironmentHint,
  overviewBanner,
  overviewRoute,
  pipelineItems,
  summaryItems,
} from "../overview/content";
import { setups } from "../setup/store";
import { navigationEntry } from "./navigation";
import { SETUP_PAGE_SLUG } from "./slugs";

const SUMMARY_ROWS = 4;
const STAGE_CELLS = 3;
const REPOSITORY_ROWS = 2;

interface Items<T> {
  items: T[];
}

/**
 * What runs where on AntelopeJS Cloud: the workspace and project this DMS
 * publishes, what each stage of the release pipeline serves, and the GitHub
 * repository the project builds from.
 */
@RegisterPage()
export class OverviewPage extends PageController(
  "overview",
  navigationEntry("overview"),
) {
  static banner = Banner({
    fetchUrl: overviewRoute(OVERVIEW_ROUTES.banner),
    realtimeTopic: PROJECT_TOPICS,
  });

  static connection = Guard({
    fetchUrl: overviewRoute(OVERVIEW_ROUTES.state),
    realtimeTopic: PROJECT_TOPICS,
    field: "connected",
    fallback: {
      title: "Put this project online with AntelopeJS Cloud",
      description:
        "Connect this DMS to an AntelopeJS Cloud workspace, then choose or create its project. Nothing is created on AntelopeJS Cloud before you apply the plan.",
      icon: "i-ph-cloud",
      actions: [
        {
          label: "Start the first-run setup",
          to: SETUP_PAGE_SLUG,
        },
      ],
    },
  })
    .child(
      "summary",
      KeyValueList({
        title: "AntelopeJS Cloud",
        fetchUrl: overviewRoute(OVERVIEW_ROUTES.summary),
        realtimeTopic: PROJECT_TOPICS,
        skeletonCount: SUMMARY_ROWS,
      }),
    )
    .child(
      "pipeline",
      Guard({
        fetchUrl: overviewRoute(OVERVIEW_ROUTES.ready),
        realtimeTopic: PROJECT_TOPICS,
        field: "ready",
        fallback: { title: "No release pipeline yet", size: "sm" },
      }).child(
        "stages",
        Section({
          title: "Release pipeline",
          description:
            "Each stage promotes the version it serves to the next, down to Production.",
          card: false,
        })
          .child(
            "stages",
            StatGroup({
              layout: "cards",
              fetchUrl: overviewRoute(OVERVIEW_ROUTES.pipeline),
              realtimeTopic: PROJECT_TOPICS,
              skeletonCount: STAGE_CELLS,
              empty: {
                title: "No stage yet",
                description:
                  "Name environments preview, staging or production to order them.",
              },
            }),
          )
          .child(
            "hint",
            Banner({
              fetchUrl: overviewRoute(OVERVIEW_ROUTES.hint),
              realtimeTopic: PROJECT_TOPICS,
            }),
          ),
      ),
    );

  static repository = Guard({
    fetchUrl: overviewRoute(OVERVIEW_ROUTES.remote),
    field: "remote",
    fallback: NO_GITHUB_REMOTE,
  }).child(
    "details",
    KeyValueList({
      title: "Repository",
      fetchUrl: overviewRoute(OVERVIEW_ROUTES.repository),
      skeletonCount: REPOSITORY_ROWS,
    }),
  );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  private stored(): Promise<CurrentConnection | undefined> {
    return readConnection(this.tenantId);
  }

  @Get(OVERVIEW_ROUTES.state)
  async readState(): Promise<GuardAnswer> {
    const view = toView(await this.stored(), new Date());
    return { connected: view.state === "connected" };
  }

  @Get(OVERVIEW_ROUTES.ready)
  async readReady(): Promise<ReadyAnswer> {
    return projectReadiness(toView(await this.stored(), new Date()));
  }

  @Get(OVERVIEW_ROUTES.banner)
  async readBanner(): Promise<BannerContent | null> {
    const stored = await this.stored();
    if (stored?.state !== "connected") return null;
    const { projectId } = stored;
    const [access, setup] = await Promise.all([
      readCloud<unknown>(stored, (api) =>
        projectId === null ? api.listProjects() : api.readProject(projectId),
      ),
      setups().read(this.tenantId),
    ]);
    return overviewBanner(
      toView(stored, new Date()),
      access.kind,
      setup?.applied?.projectId === projectId,
    );
  }

  @Get(OVERVIEW_ROUTES.summary)
  async readSummary(): Promise<Items<KeyValueListItem>> {
    const stored = await this.stored();
    const view = toView(stored, new Date());
    if (stored?.state !== "connected" || stored.projectId === null) {
      return { items: summaryItems(view, undefined, undefined) };
    }
    const { projectId } = stored;
    const [project, repository] = await Promise.all([
      readCloud(stored, (api) => api.readProject(projectId)),
      readCloud(stored, (api) => api.projectRepository.read(projectId)),
    ]);
    return { items: summaryItems(view, project, repository) };
  }

  @Get(OVERVIEW_ROUTES.pipeline)
  async readPipeline(): Promise<Items<StatGroupItem>> {
    return {
      items: pipelineItems(await readEnvironments(await this.stored())),
    };
  }

  @Get(OVERVIEW_ROUTES.hint)
  async readHint(): Promise<BannerContent | null> {
    return oneEnvironmentHint(await readEnvironments(await this.stored()));
  }

  @Get(OVERVIEW_ROUTES.remote)
  async readRemote(): Promise<RemoteAnswer> {
    return remoteAnswer(await readPublishedRepository());
  }

  @Get(OVERVIEW_ROUTES.repository)
  async readRepository(): Promise<Items<KeyValueListItem>> {
    return { items: repositoryItems(await readPublishedRepository()) };
  }
}
