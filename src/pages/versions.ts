import { Get } from "@antelopejs/interface-api";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import {
  DefaultDisplays,
  TableView,
} from "@antelopejs/interface-dms/base/table-view";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { cloudSettings } from "../config";
import { shortSha } from "../git/refs";
import { readRepository } from "../git/repository";
import { listVersions, type VersionSummary } from "../git/versions";
import { navigationEntry } from "./navigation";
import { detailPageSlug, modulePageSlug } from "./slugs";

const LIST_ROUTE = "/list";

/** A version as a row of the Versions table, with the cells it draws as such. */
export type VersionRow = VersionSummary & {
  readonly shortCommit: string;
  readonly authorName: string;
};

/** Where the page of one version lives, `{{row.number}}` filled from a table row. */
const VERSION_PAGE = `${detailPageSlug("version")}/{{row.number}}`;

/** Every published version of the project and the environments on each. */
@RegisterPage()
export class VersionsPage extends PageController(
  "versions",
  navigationEntry("versions"),
) {
  static versions = TableView.fromSource({
    fetchUrl: pageRoutePath(modulePageSlug("versions"), LIST_ROUTE),
    rowIdKey: "tag",
    rowClick: "single",
    searchPlaceholder: "Search versions",
    columns: {
      name: {
        name: "Version",
        type: new DefaultDataTypes.StringType(),
        display: new DefaultDisplays.TwoLineDisplay({ subField: "tag" }),
        order: 0,
      },
      message: {
        name: "Summary",
        type: new DefaultDataTypes.StringType(),
        order: 1,
      },
      shortCommit: {
        name: "Commit",
        type: new DefaultDataTypes.StringType(),
        display: new DefaultDisplays.MonoDisplay(),
        order: 2,
      },
      authorName: {
        name: "Author",
        type: new DefaultDataTypes.StringType(),
        order: 3,
      },
      publishedAt: {
        name: "Published",
        type: new DefaultDataTypes.DateType(),
        order: 4,
        sortable: true,
      },
      environments: {
        name: "Environments",
        type: new DefaultDataTypes.StringType(),
        display: new DefaultDisplays.PillsDisplay({ emptyLabel: "None" }),
        order: 5,
      },
    },
    rowActions: {
      custom: [
        {
          label: "Open {name}",
          icon: "i-ph-arrow-right",
          target: { type: "page", url: VERSION_PAGE },
          isDefault: true,
        },
      ],
    },
    emptyStates: {
      firstRun: {
        title: "No version published yet",
        description:
          "Publish your unpublished changes to make the first version, release/v1.",
        icon: "i-ph-tag",
        actions: [
          {
            label: "Review unpublished changes",
            to: modulePageSlug("changes"),
          },
        ],
      },
    },
  });

  @Get(LIST_ROUTE)
  async list(): Promise<{ results: VersionRow[]; total: number }> {
    const read = await readRepository(cloudSettings().repositoryPath, "recent");
    if (read.kind === "refused") return { results: [], total: 0 };
    const results = listVersions(read.snapshot).map((version) => ({
      ...version,
      shortCommit: shortSha(version.commit),
      authorName: version.author.name,
    }));
    return { results, total: results.length };
  }
}
