import { cloudSettings } from "../config";

/**
 * What a page says once AntelopeJS Cloud no longer has the project it reads:
 * `choose`, the page's own words for choosing another. Nobody chooses the
 * project of a development environment, so there the text only says that it
 * is gone.
 */
export function missingProjectText(choose: string): string {
  return cloudSettings().managed
    ? "The project this development environment was made for is gone."
    : choose;
}
