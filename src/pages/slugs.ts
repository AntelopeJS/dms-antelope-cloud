import { MODULE_URL_PREFIX } from "@antelopejs/interface-dms/page";
import type { BuiltPageId } from "./navigation";

/** The id the module registers under, and the segment of its pages' URLs. */
export const MODULE_ID = "antelope-cloud";

/** The full slug of a built page, such as `/modules/antelope-cloud/connection`. */
export function modulePageSlug(id: BuiltPageId): string {
  return `${MODULE_URL_PREFIX}/${MODULE_ID}/${id}`;
}

/**
 * The full slug of a page the sidebar does not list, such as
 * `/modules/antelope-cloud/version/:number` for the URL slug
 * `version/:number`. The sidebar groups add no URL segment.
 */
export function detailPageSlug(urlSlug: string): string {
  return `${MODULE_URL_PREFIX}/${MODULE_ID}/${urlSlug}`;
}

/** The full slug of one deployment's page. */
export function deploymentPageSlug(deploymentId: string): string {
  return `${detailPageSlug("deployment")}/${encodeURIComponent(deploymentId)}`;
}

/** The full slug of the First-run setup, `/modules/antelope-cloud/setup`. */
export const SETUP_PAGE_SLUG = detailPageSlug("setup");
