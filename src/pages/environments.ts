import {
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
} from "@antelopejs/interface-api";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { Guard } from "@antelopejs/interface-dms/base/guard";
import {
  DefaultLayout,
  type PageHeaderButton,
} from "@antelopejs/interface-dms/base/layouts";
import {
  DefaultDisplays,
  tableViewFromSource,
} from "@antelopejs/interface-dms/base/table-view";
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import {
  announceProject,
  PROJECT_TOPIC,
  PROJECT_TOPICS,
} from "../connection/announce";
import { readConnection, type CurrentConnection } from "../connection/current";
import { toView } from "../connection/view";
import {
  addDashboard,
  dashboardDialog,
  readDashboards,
} from "../dashboard/actions";
import { readDashboardBuild } from "../dashboard/dockerfile";
import * as actions from "../environments/actions";
import {
  addressDialog,
  appAddressOf,
  giveAddress,
} from "../environments/address";
import {
  type EnvironmentList,
  type EnvironmentsRoute,
  ENVIRONMENTS_ROUTES,
  environmentsRoute,
  environmentRows,
  environmentsBanner,
  newEnvironmentDialog,
  promoteDialog,
  projectReadiness,
  type ReadyAnswer,
} from "../environments/content";
import { readProjectConfig } from "../variables/project-config";
import { navigationEntry } from "./navigation";
import { SETUP_PAGE_SLUG } from "./slugs";

const ROW_ID = "{{row._id}}";

function rowRoute(route: EnvironmentsRoute): string {
  return `${environmentsRoute(route)}?environment=${ROW_ID}`;
}

/** The promotion of the version a row shows, so that no other one is promoted. */
function promotionRoute(route: EnvironmentsRoute): string {
  return `${rowRoute(route)}&commit={{row.servedCommit}}`;
}

const text = new DefaultDataTypes.StringType();

const ENVIRONMENTS_TABLE = tableViewFromSource({
  fetchUrl: environmentsRoute(ENVIRONMENTS_ROUTES.rows),
  realtimeTopic: PROJECT_TOPIC,
  labelKey: "label",
  columns: {
    order: { name: "#", type: text, order: 0, size: 56 },
    label: {
      name: "Environment",
      type: text,
      order: 1,
      display: new DefaultDisplays.TwoLineDisplay({ subField: "branch" }),
    },
    address: {
      name: "Address",
      type: new DefaultDataTypes.UrlType(),
      order: 2,
    },
    dashboard: {
      name: "Dashboard",
      type: new DefaultDataTypes.UrlType(),
      order: 3,
    },
    serving: {
      name: "Serving",
      type: text,
      order: 4,
      display: new DefaultDisplays.TwoLineDisplay({
        subField: "servingSince",
        emptyLabel: "Nothing yet",
      }),
    },
    state: {
      name: "State",
      type: text,
      order: 5,
      display: new DefaultDisplays.StatusPillDisplay({
        toneField: "stateTone",
        subField: "stateDetail",
      }),
    },
    promotesTo: { name: "Promotes to", type: text, order: 6 },
  },
  rowActions: {
    menuLabel: "Actions for {label}",
    custom: [
      {
        id: "promote",
        label: "Promote to {promotesTo}",
        icon: "i-ph-arrow-fat-lines-up",
        isVisible: true,
        showLabel: true,
        rule: { field: "promotesTo", notEquals: null },
        target: {
          type: "api",
          url: promotionRoute(ENVIRONMENTS_ROUTES.promote),
          method: "POST",
          successMessage: "Promotion started",
        },
        confirm: { from: promotionRoute(ENVIRONMENTS_ROUTES.promoteDialog) },
      },
      {
        id: "address",
        label: "Give it an address",
        icon: "i-ph-globe",
        rule: { field: "address", equals: null },
        target: {
          type: "api",
          url: rowRoute(ENVIRONMENTS_ROUTES.address),
          method: "POST",
          successMessage: "The environment has its address",
        },
        confirm: { from: rowRoute(ENVIRONMENTS_ROUTES.addressDialog) },
      },
      {
        id: "dashboard",
        label: "Add the dashboard",
        icon: "i-ph-layout",
        rule: { field: "canAddDashboard", equals: true },
        target: {
          type: "api",
          url: rowRoute(ENVIRONMENTS_ROUTES.dashboard),
          method: "POST",
          successMessage: "The environment has its dashboard",
        },
        confirm: { from: rowRoute(ENVIRONMENTS_ROUTES.dashboardDialog) },
      },
      {
        id: "delete",
        label: "Delete",
        icon: "i-ph-trash",
        color: "error",
        rule: { field: "isProtected", equals: false },
        target: {
          type: "api",
          url: rowRoute(ENVIRONMENTS_ROUTES.delete),
          method: "POST",
          successMessage: "Environment deleted",
        },
        confirm: {
          title: "Delete {label}?",
          description:
            "The environment, its services and its address are removed from AntelopeJS Cloud. Its branch stays in the repository.",
          icon: "i-ph-trash",
          color: "error",
          confirmLabel: "Delete environment",
          confirmText: "{name}",
        },
      },
    ],
  },
  emptyStates: {
    error: {
      title: "AntelopeJS Cloud did not list the environments",
      description: "The banner above says why.",
    },
  },
  footer: {
    hint: "Environments live in AntelopeJS Cloud: the console and this page show the same list.",
  },
});

const NEW_ENVIRONMENT: PageHeaderButton = {
  label: "New environment",
  icon: "i-ph-plus",
  target: {
    type: "api",
    url: environmentsRoute(ENVIRONMENTS_ROUTES.create),
    method: "POST",
    successMessage: "Environment created",
  },
  confirm: { from: environmentsRoute(ENVIRONMENTS_ROUTES.newDialog) },
  availability: async ({ tenantId }) => {
    const view = toView(await readConnection(tenantId), new Date());
    return projectReadiness(view).ready ? undefined : { hidden: true };
  },
};

/**
 * The project's environments: each a branch AntelopeJS Cloud builds and
 * serves. The pipeline's stages come first, in order, each promoting to the
 * next; the owner creates and deletes environments here.
 */
@RegisterPage()
export class EnvironmentsPage extends PageController(
  "environments",
  { ...navigationEntry("environments"), live: {} },
  DefaultLayout({ headerActions: [NEW_ENVIRONMENT] }),
) {
  static banner = Banner({
    fetchUrl: environmentsRoute(ENVIRONMENTS_ROUTES.banner),
    realtimeTopic: PROJECT_TOPICS,
  });

  static project = Guard({
    fetchUrl: environmentsRoute(ENVIRONMENTS_ROUTES.state),
    realtimeTopic: PROJECT_TOPICS,
    field: "ready",
    fallback: {
      title: "Not connected to AntelopeJS Cloud",
      description:
        "Connect this DMS and choose its project to manage its environments.",
      icon: "i-ph-stack",
      actions: [{ label: "Open first-run setup", to: SETUP_PAGE_SLUG }],
    },
  }).child("environments", ENVIRONMENTS_TABLE);

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  private stored(): Promise<CurrentConnection | undefined> {
    return readConnection(this.tenantId);
  }

  @Get(ENVIRONMENTS_ROUTES.state)
  async readState(): Promise<ReadyAnswer> {
    return projectReadiness(toView(await this.stored(), new Date()));
  }

  @Get(ENVIRONMENTS_ROUTES.banner)
  async readBanner(): Promise<BannerContent | null> {
    return environmentsBanner(
      await actions.readEnvironments(await this.stored()),
    );
  }

  @Get(ENVIRONMENTS_ROUTES.rows)
  async readRows(): Promise<EnvironmentList> {
    const environments = await actions.listEnvironments(this.tenantId);
    const results = environmentRows(
      environments,
      await readDashboards(this.tenantId, environments),
    );
    return { results, total: results.length };
  }

  @Get(ENVIRONMENTS_ROUTES.promoteDialog)
  async readPromoteDialog(
    @Parameter("environment", "query") environmentId: unknown,
    @Parameter("commit", "query") commit: unknown,
  ): Promise<ConfirmDialogSerialized> {
    const dialog = promoteDialog(
      await actions.readEnvironments(await this.stored()),
      actions.parseEnvironmentId(environmentId),
      actions.parseShownCommit(commit),
    );
    if (dialog.blocked) await announceProject(this.tenantId);
    return dialog;
  }

  @Get(ENVIRONMENTS_ROUTES.newDialog)
  async readNewDialog(): Promise<ConfirmDialogSerialized> {
    return newEnvironmentDialog(
      await actions.readEnvironments(await this.stored()),
    );
  }

  @Get(ENVIRONMENTS_ROUTES.addressDialog)
  async readAddressDialog(
    @Parameter("environment", "query") environmentId: unknown,
  ): Promise<ConfirmDialogSerialized> {
    const id = actions.parseEnvironmentId(environmentId);
    const [environments, config] = await Promise.all([
      actions.listEnvironments(this.tenantId),
      readProjectConfig(),
    ]);
    return addressDialog(
      environments.find((environment) => environment.id === id)?.name,
      appAddressOf(config),
    );
  }

  @Post(ENVIRONMENTS_ROUTES.address)
  async giveAddress(
    @Parameter("environment", "query") environmentId: unknown,
  ): Promise<object> {
    await giveAddress(this.tenantId, actions.parseEnvironmentId(environmentId));
    return {};
  }

  @Get(ENVIRONMENTS_ROUTES.dashboardDialog)
  async readDashboardDialog(
    @Parameter("environment", "query") environmentId: unknown,
  ): Promise<ConfirmDialogSerialized> {
    const id = actions.parseEnvironmentId(environmentId);
    const [environments, build] = await Promise.all([
      actions.listEnvironments(this.tenantId),
      readDashboardBuild(),
    ]);
    return dashboardDialog(
      environments.find((environment) => environment.id === id)?.name,
      build,
    );
  }

  @Post(ENVIRONMENTS_ROUTES.dashboard)
  async addDashboard(
    @Parameter("environment", "query") environmentId: unknown,
  ): Promise<object> {
    await addDashboard(
      this.tenantId,
      actions.parseEnvironmentId(environmentId),
    );
    return {};
  }

  @Post(ENVIRONMENTS_ROUTES.promote)
  async promote(
    @Parameter("environment", "query") environmentId: unknown,
    @Parameter("commit", "query") commit: unknown,
  ): Promise<HTTPResult> {
    const started = await actions.promote(
      this.tenantId,
      actions.parseEnvironmentId(environmentId),
      actions.parseShownCommit(commit),
    );
    return new HTTPResult(202, started);
  }

  @Post(ENVIRONMENTS_ROUTES.create)
  async create(@JSONBody() body: unknown): Promise<object> {
    await actions.createEnvironment(
      this.tenantId,
      actions.parseNewEnvironment(body),
    );
    return {};
  }

  @Post(ENVIRONMENTS_ROUTES.delete)
  async delete(
    @Parameter("environment", "query") environmentId: unknown,
  ): Promise<object> {
    await actions.deleteEnvironment(
      this.tenantId,
      actions.parseEnvironmentId(environmentId),
    );
    return {};
  }
}
