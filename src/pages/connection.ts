import type { CloudApi } from "@antelopejs/cloud-sdk";
import { Get, JSONBody, Post } from "@antelopejs/interface-api";
import type { User } from "@antelopejs/interface-dms/auth/db";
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
import type { ConfirmDialogSerialized } from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { PageController, RegisterPage } from "@antelopejs/interface-dms/page";
import { connectionItems, probeCloud } from "../cloud-status";
import { cloudSettings } from "../config";
import * as actions from "../connection/actions";
import { CONNECTION_TOPIC } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import * as content from "../connection/content";
import {
  CONNECTION_ROUTES,
  type ConnectionRoute,
  connectionRoute,
  type GuardAnswer,
} from "../connection/content";
import {
  type ActiveConnection,
  type CurrentConnection,
  isManaged,
  readConnection,
} from "../connection/current";
import { readPublishedRepository } from "../connection/repository";
import { type ConnectionView, toView } from "../connection/view";
import { navigationEntry } from "./navigation";
import { SETUP_PAGE_SLUG } from "./slugs";

const STATUS_ROWS = 3;

function details(route: ConnectionRoute) {
  return KeyValueList({
    fetchUrl: connectionRoute(route),
    realtimeTopic: CONNECTION_TOPIC,
  });
}

function fetchedBanner(route: ConnectionRoute) {
  return Banner({
    fetchUrl: connectionRoute(route),
    realtimeTopic: CONNECTION_TOPIC,
  });
}

interface Items {
  items: KeyValueListItem[];
}

/**
 * Asks the cloud what the connection's token reaches: the workspace's
 * projects, or only the project of a connection the cloud manages, whose
 * token the workspace endpoints refuse.
 */
function probeAccess(
  api: CloudApi,
  stored: ActiveConnection,
): Promise<content.CloudProject | content.CloudProjects> {
  return isManaged(stored)
    ? api.readProject(stored.projectId)
    : api.listProjects();
}

/**
 * How this project reaches AntelopeJS Cloud: the device sign-in, the workspace
 * and project it publishes to, the repository it builds from, and the API it
 * talks to. The workspace's token stays on the server.
 */
@RegisterPage()
export class ConnectionPage extends PageController(
  "connection",
  navigationEntry("connection"),
) {
  static banner = fetchedBanner(CONNECTION_ROUTES.banner);

  static connection = Guard({
    fetchUrl: connectionRoute(CONNECTION_ROUTES.state),
    realtimeTopic: CONNECTION_TOPIC,
    field: "connected",
    fallback: {
      title: "Not connected",
      description:
        "Connect this DMS to an AntelopeJS Cloud workspace to choose the project it publishes. The workspace token stays encrypted on this server.",
      icon: "i-ph-plugs-connected",
      actions: [{ label: "Start the first-run setup", to: SETUP_PAGE_SLUG }],
    },
  })
    .child(
      "account",
      Section({
        title: "Account",
        card: false,
        description: "Who signed this DMS in, and how the sign-in is kept.",
      }).child("details", details(CONNECTION_ROUTES.account)),
    )
    .child(
      "workspace",
      Section({
        title: "Workspace and project",
        card: false,
        description: "Where this project's environments run.",
      }).child("details", details(CONNECTION_ROUTES.workspace)),
    )
    .child(
      "repository",
      Section({
        title: "Repository",
        card: false,
        description:
          "AntelopeJS Cloud builds each environment from its branch on GitHub.",
      }).child("details", details(CONNECTION_ROUTES.repository)),
    )
    .child(
      "danger",
      Section({ title: "Danger zone", danger: true })
        .child("disconnect", fetchedBanner(CONNECTION_ROUTES.disconnectBanner))
        .child("signOut", fetchedBanner(CONNECTION_ROUTES.signOutBanner)),
    );

  static status = KeyValueList({
    title: "AntelopeJS Cloud API",
    fetchUrl: connectionRoute(CONNECTION_ROUTES.apiStatus),
    fetchOnServer: false,
    skeletonCount: STATUS_ROWS,
  });

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  declare user: User;

  private stored(): Promise<CurrentConnection | undefined> {
    return readConnection(this.tenantId);
  }

  private async view(): Promise<ConnectionView> {
    return toView(await this.stored(), new Date());
  }

  @Get(CONNECTION_ROUTES.banner)
  async readBanner(): Promise<BannerContent | null> {
    const stored = await this.stored();
    const view = toView(stored, new Date());
    const access =
      stored?.state === "connected"
        ? await readCloud(stored, (api) => probeAccess(api, stored))
        : undefined;
    return content.connectionBanner(view, access?.kind);
  }

  @Get(CONNECTION_ROUTES.state)
  async readState(): Promise<GuardAnswer> {
    return content.guardAnswer(await this.view());
  }

  @Get(CONNECTION_ROUTES.account)
  async readAccount(): Promise<Items> {
    return { items: content.accountItems(await this.view()) };
  }

  @Get(CONNECTION_ROUTES.workspace)
  async readWorkspace(): Promise<Items> {
    const stored = await this.stored();
    const view = toView(stored, new Date());
    if (stored?.state !== "connected" || stored.projectId === null) {
      return { items: content.workspaceItems(view, undefined) };
    }
    const { projectId } = stored;
    const project = await readCloud(stored, (api) =>
      api.readProject(projectId),
    );
    return { items: content.workspaceItems(view, project) };
  }

  @Get(CONNECTION_ROUTES.repository)
  async readRepository(): Promise<Items> {
    return {
      items: content.repositoryItems(await readPublishedRepository()),
    };
  }

  @Get(CONNECTION_ROUTES.disconnectBanner)
  async readDisconnectBanner(): Promise<BannerContent | null> {
    return content.disconnectBanner(await this.view());
  }

  @Get(CONNECTION_ROUTES.signOutBanner)
  async readSignOutBanner(): Promise<BannerContent | null> {
    return content.signOutBanner(await this.view());
  }

  @Get(CONNECTION_ROUTES.projectDialog)
  async readProjectDialog(): Promise<ConfirmDialogSerialized> {
    const stored = await this.stored();
    if (stored?.state === "connected" && isManaged(stored)) {
      return content.managedProjectDialog();
    }
    return content.projectDialog(
      stored?.state === "connected"
        ? await readCloud(stored, (api) => api.listProjects())
        : undefined,
    );
  }

  @Post(CONNECTION_ROUTES.connect)
  async connect(): Promise<object> {
    await actions.connect(this.tenantId, {
      userId: this.user._id,
      name: this.user.name,
    });
    return {};
  }

  @Post(CONNECTION_ROUTES.cancel)
  async cancel(): Promise<object> {
    await actions.cancel(this.tenantId);
    return {};
  }

  @Post(CONNECTION_ROUTES.project)
  async chooseProject(@JSONBody() body: unknown): Promise<object> {
    await actions.chooseProject(
      this.tenantId,
      actions.parseProjectChoice(body),
    );
    return {};
  }

  @Post(CONNECTION_ROUTES.disconnect)
  async disconnect(): Promise<object> {
    await actions.disconnect(this.tenantId);
    return {};
  }

  @Post(CONNECTION_ROUTES.signOut)
  async signOut(): Promise<object> {
    await actions.signOut(this.tenantId);
    return {};
  }

  @Get(CONNECTION_ROUTES.apiStatus)
  async readApiStatus(): Promise<Items> {
    const { apiUrl } = cloudSettings();
    return { items: connectionItems(apiUrl, await probeCloud(apiUrl)) };
  }
}
