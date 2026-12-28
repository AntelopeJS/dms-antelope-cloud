import { Get, HTTPResult, Parameter } from "@antelopejs/interface-api";
import type { CodeBlockResponse } from "@antelopejs/interface-dms/base/code-block";
import { CodeBlock } from "@antelopejs/interface-dms/base/code-block";
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { Grid, GridRow } from "@antelopejs/interface-dms/base/grid";
import { Guard } from "@antelopejs/interface-dms/base/guard";
import {
  KeyValueList,
  type KeyValueListItem,
} from "@antelopejs/interface-dms/base/key-value-list";
import {
  PageController,
  pageRoutePath,
  RegisterPage,
} from "@antelopejs/interface-dms/page";
import { cloudSettings } from "../config";
import { environmentBranch, shortSha } from "../git/refs";
import { readRepository } from "../git/repository";
import {
  readVersion,
  type VersionAt,
  type VersionDetail,
  versionAt,
} from "../git/versions";
import { navigationEntry } from "./navigation";
import { detailPageSlug } from "./slugs";
import { VersionsPage } from "./versions";

const DETAILS_ROUTE = "/details";
const FACTS_ROUTE = "/facts";
const NOTES_ROUTE = "/release-notes";
const ENVIRONMENTS_ROUTE = "/environments";
const VERSION_NUMBER = /^[1-9]\d{0,8}$/u;
const NUMBER_PARAMETER = "number";
const FILES_SPAN = 2;
const FACT_ROWS = 6;

/** The page's routes as a block reads them, the version number taken from the page URL. */
function routeUrl(route: string): string {
  return pageRoutePath(detailPageSlug("version/{{params.number}}"), route);
}

function versionPage(number: number): string {
  return `${detailPageSlug("version")}/${number}`;
}

function notFound(): HTTPResult {
  return new HTTPResult(404, {
    message: "$dms_antelope_cloud.errors.version_not_found",
  });
}

/** The published version a page URL names, or `null` when there is none. */
async function readVersionAt(raw: string): Promise<VersionAt | null> {
  if (!VERSION_NUMBER.test(raw)) return null;
  const read = await readRepository(cloudSettings().repositoryPath, "recent");
  return read.kind === "read" ? versionAt(read.snapshot, Number(raw)) : null;
}

function factItems({ summary, previous }: VersionAt): KeyValueListItem[] {
  return [
    { id: "tag", label: "Tag", value: summary.tag, type: "mono", copy: true },
    {
      id: "commit",
      label: "Commit",
      value: shortSha(summary.commit),
      type: "mono",
      copyValue: summary.commit,
    },
    { id: "message", label: "Message", value: summary.message },
    {
      id: "author",
      label: "Author",
      value: summary.author.name,
      detail: summary.author.email,
    },
    {
      id: "published",
      label: "Published",
      value: summary.publishedAt,
      type: "date",
    },
    previous
      ? {
          id: "previous",
          label: "Previous",
          value: `${previous.name} · ${previous.tag}`,
          type: "link",
          to: versionPage(previous.number),
        }
      : { id: "previous", label: "Previous", value: "None, the first version" },
  ];
}

function environmentItems({ summary }: VersionAt): KeyValueListItem[] {
  return summary.environments.map((name) => ({
    id: name,
    label: name,
    value: environmentBranch(name),
    type: "mono",
  }));
}

/**
 * One published version: its tag, its release notes, the files changed since
 * the published version before it, and the environments it is on. A
 * version whose tag origin lacks answers 404, as one that does not exist.
 */
@RegisterPage()
export class VersionPage extends PageController("version", {
  ...navigationEntry("versions"),
  displayName: "Version",
  description: "One published version, and the environments it is on.",
  urlSlug: `version/:${NUMBER_PARAMETER}`,
  hidden: true,
  parent: VersionsPage,
}) {
  static version = Guard({
    fetchUrl: routeUrl(FACTS_ROUTE),
    when: "notFound",
    fallback: {
      title: "No such version",
      description: "This repository has published no version with this number.",
      icon: "i-ph-tag",
    },
  }).child(
    "content",
    Grid()
      .child(
        "summary",
        GridRow()
          .child(
            "files",
            CustomComponent("AntelopeCloudChangedFiles")
              .options({
                fetchUrl: routeUrl(DETAILS_ROUTE),
                field: "files",
                routePattern: detailPageSlug(`version/:${NUMBER_PARAMETER}`),
              })
              .meta({
                name: "$dms_antelope_cloud.changed_files.name",
                description: "$dms_antelope_cloud.changed_files.description",
                icon: "i-ph-file-code",
              }),
            { colSpan: FILES_SPAN },
          )
          .child(
            "details",
            KeyValueList({
              title: "Details",
              fetchUrl: routeUrl(FACTS_ROUTE),
              skeletonCount: FACT_ROWS,
            }),
          ),
      )
      .child(
        "notes",
        GridRow()
          .child(
            "releaseNotes",
            Guard({
              fetchUrl: routeUrl(NOTES_ROUTE),
              field: "code",
              fallback: {
                title: "No release notes",
                description:
                  "This version was published without release notes.",
                icon: "i-ph-note-blank",
              },
            }).child(
              "text",
              CodeBlock({
                title: "Release notes",
                fetchUrl: routeUrl(NOTES_ROUTE),
                language: "text",
                wrap: true,
              }),
            ),
            { colSpan: FILES_SPAN },
          )
          .child(
            "environments",
            KeyValueList({
              title: "Environments",
              fetchUrl: routeUrl(ENVIRONMENTS_ROUTE),
              empty: {
                title: "On no environment",
                description: "No env/* branch points to this version's commit.",
              },
            }),
          ),
      ),
  );

  @Get(DETAILS_ROUTE)
  async details(
    @Parameter(NUMBER_PARAMETER) raw: string,
  ): Promise<VersionDetail | HTTPResult> {
    if (!VERSION_NUMBER.test(raw)) return notFound();
    const read = await readRepository(cloudSettings().repositoryPath, "recent");
    const detail =
      read.kind === "read"
        ? await readVersion(read.snapshot, Number(raw))
        : null;
    return detail ?? notFound();
  }

  @Get(FACTS_ROUTE)
  async facts(
    @Parameter(NUMBER_PARAMETER) raw: string,
  ): Promise<{ items: KeyValueListItem[] } | HTTPResult> {
    const found = await readVersionAt(raw);
    return found ? { items: factItems(found) } : notFound();
  }

  @Get(NOTES_ROUTE)
  async releaseNotes(
    @Parameter(NUMBER_PARAMETER) raw: string,
  ): Promise<CodeBlockResponse | HTTPResult> {
    const found = await readVersionAt(raw);
    return found ? { code: found.release.notes, language: "text" } : notFound();
  }

  @Get(ENVIRONMENTS_ROUTE)
  async environments(
    @Parameter(NUMBER_PARAMETER) raw: string,
  ): Promise<{ items: KeyValueListItem[] } | HTTPResult> {
    const found = await readVersionAt(raw);
    return found ? { items: environmentItems(found) } : notFound();
  }
}
