import {
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
  type QueryValue,
} from "@antelopejs/interface-api";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  Banner,
  type BannerContent,
} from "@antelopejs/interface-dms/base/banner";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { Grid, GridRow } from "@antelopejs/interface-dms/base/grid";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import type { EnvironmentDetail } from "@antelopejs/cloud-sdk";
import { cloudSettings } from "../config";
import { readConnection } from "../connection/current";
import { readEnvironments } from "../environments/actions";
import {
  publishTargetNames,
  publishTargetRefusal,
} from "../environments/publish-targets";
import {
  type ChangesSummary,
  readChanges,
  readRepositoryRefusal,
} from "../git/changes";
import {
  gitIdentity,
  inputRefusal,
  publishInputSchema,
} from "../git/publish-input";
import { currentJob, startPublish } from "../git/publisher";
import type { Refusal } from "../git/refusal";
import { RESOURCES_ROUTES, resourcesRoute } from "../resources/routes";
import { incompleteRefusal } from "../setup/guard";
import { DEPLOYMENTS_ROUTES } from "./deployments";
import { navigationEntry } from "./navigation";
import { queryText } from "./query";
import { modulePageSlug } from "./slugs";

const SUMMARY_ROUTE = "/summary";
const PUBLISH_ROUTE = "/publish";
const REFUSAL_ROUTE = "/refusal";
const SLUG = modulePageSlug("changes");
const SUMMARY_URL = pageRoutePath(SLUG, SUMMARY_ROUTE);
const PUBLISH_URL = pageRoutePath(SLUG, PUBLISH_ROUTE);
const DEPLOYMENTS_SLUG = modulePageSlug("deployments");
const FILES_SPAN = 2;
const NO_ENVIRONMENTS = "none";

/** The banner title of each refusal that comes from the repository itself. */
const REPOSITORY_REFUSALS: ReadonlyMap<Refusal["code"], string> = new Map([
  ["not_a_repository", "This project is not a git repository"],
  ["no_origin", "Origin is not available"],
  ["detached_head", "HEAD is detached"],
  ["on_environment_branch", "HEAD is on an environment branch"],
]);

/**
 * The edits made since the last version, and the form that publishes them
 * as the next one.
 */
@RegisterPage()
export class ChangesPage extends PageController(
  "changes",
  navigationEntry("changes"),
) {
  declare user: User;

  static refusal = Banner({
    fetchUrl: pageRoutePath(SLUG, REFUSAL_ROUTE),
    tone: "warning",
    icon: "i-ph-git-branch",
  });

  static content = Grid().child(
    "row",
    GridRow()
      .child(
        "files",
        CustomComponent("AntelopeCloudChangedFiles")
          .options({ fetchUrl: SUMMARY_URL, field: "files" })
          .meta({
            name: "$dms_antelope_cloud.changed_files.name",
            description: "$dms_antelope_cloud.changed_files.description",
            icon: "i-ph-file-code",
          }),
        { colSpan: FILES_SPAN },
      )
      .child(
        "publish",
        CustomComponent("AntelopeCloudPublishForm")
          .options({
            summaryUrl: SUMMARY_URL,
            publishUrl: PUBLISH_URL,
            statusUrl: PUBLISH_URL,
            publishNoteUrl: resourcesRoute(RESOURCES_ROUTES.publishNote),
            cloudStepsUrl: pageRoutePath(
              DEPLOYMENTS_SLUG,
              DEPLOYMENTS_ROUTES.publishSteps,
            ),
            deploymentsUrl: DEPLOYMENTS_SLUG,
          })
          .meta({
            name: "$dms_antelope_cloud.publish_form.name",
            description: "$dms_antelope_cloud.publish_form.description",
            icon: "i-ph-rocket-launch",
          }),
      ),
  );

  /** The DMS workspace of the request, bound by the page's registration. */
  declare tenantId: string;

  /**
   * The environments of the project this workspace publishes, or `undefined`
   * when it publishes none or AntelopeJS Cloud did not answer for it.
   */
  private async projectEnvironments(): Promise<
    readonly EnvironmentDetail[] | undefined
  > {
    const read = await readEnvironments(await readConnection(this.tenantId));
    return read?.kind === "ok" ? read.value : undefined;
  }

  /**
   * What is unpublished and where it can go. `?environments=none` leaves the
   * environments out, and asks AntelopeJS Cloud nothing.
   */
  @Get(SUMMARY_ROUTE)
  summary(
    @Parameter("environments", "query") environments: QueryValue,
  ): Promise<ChangesSummary> {
    return readChanges(
      cloudSettings().repositoryPath,
      currentJob(),
      queryText(environments) === NO_ENVIRONMENTS
        ? Promise.resolve(null)
        : this.projectEnvironments().then(
            (project) => project && publishTargetNames(project),
          ),
    );
  }

  @Get(REFUSAL_ROUTE)
  async refusal(): Promise<BannerContent | null> {
    const refusal = await readRepositoryRefusal(cloudSettings().repositoryPath);
    const title = refusal && REPOSITORY_REFUSALS.get(refusal.code);
    return refusal && title ? { title, description: refusal.message } : null;
  }

  @Post(PUBLISH_ROUTE)
  async publish(@JSONBody() body: unknown): Promise<HTTPResult> {
    const parsed = publishInputSchema.safeParse(body);
    if (!parsed.success) {
      return new HTTPResult(400, { refusal: inputRefusal(parsed.error) });
    }
    const refusal = publishTargetRefusal(
      await this.projectEnvironments(),
      parsed.data.environment,
    );
    if (refusal) return new HTTPResult(400, { refusal });
    const incomplete = await incompleteRefusal(
      this.tenantId,
      parsed.data.environment,
    );
    if (incomplete) return new HTTPResult(409, { refusal: incomplete });
    const answer = await startPublish(
      cloudSettings().repositoryPath,
      parsed.data,
      gitIdentity(this.user),
    );
    return answer.status === 202
      ? new HTTPResult(202, { job: answer.job })
      : new HTTPResult(answer.status, { refusal: answer.refusal });
  }

  @Get(PUBLISH_ROUTE)
  status() {
    return { job: currentJob() };
  }
}
