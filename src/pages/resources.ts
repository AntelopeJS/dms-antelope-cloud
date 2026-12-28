import {
  Get,
  Parameter,
  Post,
  type QueryValue,
} from "@antelopejs/interface-api";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { Guard } from "@antelopejs/interface-dms/base/guard";
import {
  KeyValueList,
  type KeyValueListItem,
} from "@antelopejs/interface-dms/base/key-value-list";
import {
  NavCardGrid,
  type NavCardItem,
} from "@antelopejs/interface-dms/base/nav-card-grid";
import { Section } from "@antelopejs/interface-dms/base/section";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import { PROJECT_TOPICS } from "../connection/announce";
import { readConnection, type CurrentConnection } from "../connection/current";
import { sharedReads } from "../connection/shared-reads";
import { applyResources } from "../resources/apply";
import {
  cardItem,
  derivedItems,
  limitItems,
  resourceCards,
} from "../resources/cards";
import {
  environmentItems,
  publishNote,
  resourcesBanner,
} from "../resources/content";
import { guardAnswer, type ResourcesGuardAnswer } from "../resources/guard";
import { planDialog } from "../resources/plan";
import {
  readNextPlan,
  readResources,
  type ResourcesRead,
} from "../resources/read";
import {
  ENVIRONMENT_PARAMETER,
  pageEnvironmentRoute,
  RESOURCES_ROUTES,
  RESOURCES_TOPIC,
  resourcesRoute,
} from "../resources/routes";
import { navigationEntry } from "./navigation";
import { queryText } from "./query";

const EnvironmentQuery = () => Parameter(ENVIRONMENT_PARAMETER, "query");

const TOPICS = [RESOURCES_TOPIC, ...PROJECT_TOPICS];
const CARD_COLUMNS = 3;

const shareResources = sharedReads<ResourcesRead>();

interface Items<T> {
  items: T[];
}

function environmentList() {
  return NavCardGrid({
    title: "Environments",
    description:
      "Choose the environment whose resources you want to see. AntelopeJS Cloud runs a set of databases for each one.",
    fetchUrl: resourcesRoute(RESOURCES_ROUTES.environments),
    realtimeTopic: TOPICS,
    columns: CARD_COLUMNS,
  });
}

function resourceGrid() {
  return NavCardGrid({
    fetchUrl: pageEnvironmentRoute(RESOURCES_ROUTES.cards),
    realtimeTopic: TOPICS,
    columns: CARD_COLUMNS,
    empty: {
      title: "No database to show",
      description:
        "Choose an environment above. An environment whose modules need no database lists none.",
    },
  });
}

function keyValues(
  route: typeof RESOURCES_ROUTES.derived | typeof RESOURCES_ROUTES.limits,
  title: string,
) {
  return KeyValueList({
    title,
    fetchUrl: pageEnvironmentRoute(route),
    realtimeTopic: TOPICS,
  });
}

/**
 * The environment the sidebar opens the page on: its blocks read the
 * environment from the page's URL and read nothing while it names none.
 * Every project has Production.
 */
const SIDEBAR_ENVIRONMENT = "production";

/**
 * What AntelopeJS Cloud runs for each environment of the connected project,
 * derived from the modules in the running project's `antelope.config.ts`, and
 * the plan to apply before a version needs a resource.
 */
@RegisterPage()
export class ResourcesPage extends PageController("resources", {
  ...navigationEntry("resources"),
  query: { [ENVIRONMENT_PARAMETER]: SIDEBAR_ENVIRONMENT },
}) {
  static banner = Banner({
    fetchUrl: pageEnvironmentRoute(RESOURCES_ROUTES.banner),
    realtimeTopic: TOPICS,
  });

  static connection = Guard({
    fetchUrl: resourcesRoute(RESOURCES_ROUTES.state),
    realtimeTopic: TOPICS,
    field: "ready",
    fallback: {
      title: "Nothing to show",
      description: "AntelopeJS Cloud has nothing to show for this project yet.",
      icon: "i-ph-cube",
    },
  })
    .child("environments", environmentList())
    .child(
      "resources",
      Section({
        title: "Resources",
        card: false,
        description:
          "The databases the environment runs, the ones its next version creates, and the needs AntelopeJS Cloud cannot provide.",
      }).child("cards", resourceGrid()),
    )
    .child(
      "derived",
      Section({
        title: "How this is derived",
        card: false,
        description:
          "Each module of antelope.config.ts and what it becomes on AntelopeJS Cloud: you do not declare infrastructure twice.",
      }).child("modules", keyValues(RESOURCES_ROUTES.derived, "Modules")),
    )
    .child(
      "limits",
      Section({
        title: "Limits",
        card: false,
        description: "What the plan of the workspace allows this environment.",
      }).child("ceilings", keyValues(RESOURCES_ROUTES.limits, "Plan")),
    );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  private stored(): Promise<CurrentConnection | undefined> {
    return readConnection(this.tenantId);
  }

  private async read(environment: QueryValue): Promise<ResourcesRead> {
    return readResources(
      await this.stored(),
      queryText(environment) || undefined,
    );
  }

  private async readBlock(environment: QueryValue): Promise<ResourcesRead> {
    const stored = await this.stored();
    const requested = queryText(environment) || undefined;
    if (stored?.state !== "connected") return readResources(stored, requested);
    return shareResources(
      stored,
      () => readResources(stored, requested),
      requested ?? "",
    );
  }

  @Get(RESOURCES_ROUTES.state)
  async readState(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<ResourcesGuardAnswer> {
    return guardAnswer(await this.readBlock(environment));
  }

  @Get(RESOURCES_ROUTES.banner)
  async readBanner(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<BannerContent | null> {
    return resourcesBanner(await this.readBlock(environment));
  }

  @Get(RESOURCES_ROUTES.environments)
  async readEnvironments(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<Items<NavCardItem>> {
    return { items: environmentItems(await this.readBlock(environment)) };
  }

  @Get(RESOURCES_ROUTES.cards)
  async readCards(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<Items<NavCardItem>> {
    const read = await this.readBlock(environment);
    if (read.kind !== "ok") return { items: [] };
    return {
      items: resourceCards(read.resources, read.plan).map(cardItem),
    };
  }

  @Get(RESOURCES_ROUTES.derived)
  async readDerived(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<Items<KeyValueListItem>> {
    const read = await this.readBlock(environment);
    return {
      items: read.kind === "ok" ? derivedItems(read.modules, read) : [],
    };
  }

  @Get(RESOURCES_ROUTES.limits)
  async readLimits(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<Items<KeyValueListItem>> {
    const read = await this.readBlock(environment);
    return { items: read.kind === "ok" ? limitItems(read) : [] };
  }

  @Get(RESOURCES_ROUTES.planDialog)
  async readPlanDialog(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<ConfirmDialogSerialized> {
    return planDialog(await this.read(environment));
  }

  @Get(RESOURCES_ROUTES.publishNote)
  async readPublishNote(
    @EnvironmentQuery() environment?: QueryValue,
  ): Promise<BannerContent | null> {
    return publishNote(
      await readNextPlan(
        await this.stored(),
        queryText(environment) || undefined,
      ),
    );
  }

  @Post(RESOURCES_ROUTES.apply)
  async apply(@EnvironmentQuery() environment?: QueryValue): Promise<object> {
    await applyResources(
      this.tenantId,
      await this.stored(),
      queryText(environment) || undefined,
    );
    return {};
  }
}
