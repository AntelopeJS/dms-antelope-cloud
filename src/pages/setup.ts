import { basename } from "node:path";
import { Get, JSONBody, Post } from "@antelopejs/interface-api";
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
import { cloudSettings } from "../config";
import { PROJECT_TOPICS } from "../connection/announce";
import { readCloud } from "../connection/cloud";
import {
  type GuardAnswer,
  guardAnswer,
  managedProjectDialog,
  NO_GITHUB_REMOTE,
  projectDialog,
  type RemoteAnswer,
  remoteAnswer,
  repositoryItems,
} from "../connection/content";
import {
  type CurrentConnection,
  isManaged,
  readConnection,
} from "../connection/current";
import { readPublishedRepository } from "../connection/repository";
import { toView } from "../connection/view";
import * as actions from "../setup/actions";
import { applySetup } from "../setup/apply";
import {
  type ApplyAnswer,
  applyAnswer,
  planItems,
  SETUP_ROUTES,
  setupRoute,
  stepBanner,
  stepItems,
} from "../setup/content";
import { newProjectDialog, stagesDialog } from "../setup/dialogs";
import { slugify } from "../slug";
import { navigationEntry } from "./navigation";
import { OverviewPage } from "./overview";

const STEP_ROWS = 6;
const PLAN_ROWS = 5;
const REPOSITORY_ROWS = 2;

interface Items {
  items: KeyValueListItem[];
}

/**
 * The steps that put this project online on AntelopeJS Cloud: connect, choose
 * or plan the project, check the repository, review the plan, apply it.
 * Nothing is created on AntelopeJS Cloud before the plan is applied.
 */
@RegisterPage()
export class SetupPage extends PageController("setup", {
  ...navigationEntry("overview"),
  displayName: "First-run setup",
  description: "The six steps that put the project online.",
  icon: "i-ph-flag-banner",
  urlSlug: "setup",
  hidden: true,
  parent: OverviewPage,
}) {
  static steps = KeyValueList({
    title:
      "Six steps. Nothing is created on AntelopeJS Cloud before you apply the plan.",
    fetchUrl: setupRoute(SETUP_ROUTES.steps),
    realtimeTopic: PROJECT_TOPICS,
    skeletonCount: STEP_ROWS,
  });

  static step = Banner({
    fetchUrl: setupRoute(SETUP_ROUTES.step),
    realtimeTopic: PROJECT_TOPICS,
  });

  static connection = Guard({
    fetchUrl: setupRoute(SETUP_ROUTES.state),
    realtimeTopic: PROJECT_TOPICS,
    field: "connected",
    fallback: {
      title: "Not connected",
      description:
        "Connect this DMS to an AntelopeJS Cloud workspace to plan its project.",
      icon: "i-ph-plugs-connected",
    },
  })
    .child(
      "repository",
      Guard({
        fetchUrl: setupRoute(SETUP_ROUTES.remote),
        field: "remote",
        fallback: NO_GITHUB_REMOTE,
      }).child(
        "details",
        KeyValueList({
          title: "Repository",
          fetchUrl: setupRoute(SETUP_ROUTES.repository),
          skeletonCount: REPOSITORY_ROWS,
        }),
      ),
    )
    .child(
      "plan",
      Section({
        title: "Plan",
        description:
          "What applying the plan creates or links on AntelopeJS Cloud.",
        card: false,
      }).child(
        "items",
        KeyValueList({
          fetchUrl: setupRoute(SETUP_ROUTES.plan),
          realtimeTopic: PROJECT_TOPICS,
          skeletonCount: PLAN_ROWS,
          empty: {
            title: "No project yet",
            description: "Choose the project first.",
          },
        }),
      ),
    );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  private stored(): Promise<CurrentConnection | undefined> {
    return readConnection(this.tenantId);
  }

  @Get(SETUP_ROUTES.steps)
  async readSteps(): Promise<Items> {
    const { steps } = await actions.readSetupState(this.tenantId);
    return { items: stepItems(steps) };
  }

  @Get(SETUP_ROUTES.step)
  async readStep(): Promise<BannerContent | null> {
    return stepBanner(await actions.readSetupState(this.tenantId));
  }

  @Get(SETUP_ROUTES.state)
  async readState(): Promise<GuardAnswer> {
    return guardAnswer(toView(await this.stored(), new Date()));
  }

  @Get(SETUP_ROUTES.plan)
  async readPlan(): Promise<Items> {
    return { items: planItems(await actions.readSetupState(this.tenantId)) };
  }

  @Get(SETUP_ROUTES.remote)
  async readRemote(): Promise<RemoteAnswer> {
    return remoteAnswer(await readPublishedRepository());
  }

  @Get(SETUP_ROUTES.repository)
  async readRepository(): Promise<Items> {
    return { items: repositoryItems(await readPublishedRepository()) };
  }

  @Get(SETUP_ROUTES.newProjectDialog)
  async readNewProjectDialog(): Promise<ConfirmDialogSerialized> {
    const stored = await this.stored();
    if (stored?.state === "connected" && isManaged(stored)) {
      return managedProjectDialog();
    }
    return newProjectDialog(
      stored?.state === "connected"
        ? await readCloud(stored, (api) => api.onboardingState())
        : undefined,
      slugify(basename(cloudSettings().repositoryPath)),
    );
  }

  @Get(SETUP_ROUTES.existingProjectDialog)
  async readExistingProjectDialog(): Promise<ConfirmDialogSerialized> {
    const stored = await this.stored();
    if (stored?.state === "connected" && isManaged(stored)) {
      return managedProjectDialog();
    }
    return projectDialog(
      stored?.state === "connected"
        ? await readCloud(stored, (api) => api.listProjects())
        : undefined,
    );
  }

  @Get(SETUP_ROUTES.stagesDialog)
  async readStagesDialog(): Promise<ConfirmDialogSerialized> {
    return stagesDialog(await actions.readSetup(this.tenantId));
  }

  @Post(SETUP_ROUTES.planNewProject)
  async planNewProject(@JSONBody() body: unknown): Promise<object> {
    await actions.planNewProject(this.tenantId, actions.parseNewProject(body));
    return {};
  }

  @Post(SETUP_ROUTES.planExistingProject)
  async planExistingProject(@JSONBody() body: unknown): Promise<object> {
    await actions.planExistingProject(
      this.tenantId,
      actions.parseExistingProject(body),
    );
    return {};
  }

  @Post(SETUP_ROUTES.planStages)
  async planStages(@JSONBody() body: unknown): Promise<object> {
    await actions.planStages(this.tenantId, actions.parseStages(body));
    return {};
  }

  @Post(SETUP_ROUTES.apply)
  async apply(): Promise<ApplyAnswer> {
    return applyAnswer(await applySetup(this.tenantId));
  }
}
