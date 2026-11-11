const DIACRITICS = /[̀-ͯ]/g;
const NON_SLUG_CHARACTERS = /[^a-z0-9-]+/g;
const DASH_RUNS = /-{2,}/g;
const EDGE_DASHES = /^-+|-+$/g;
const MAX_DNS_LABEL_LENGTH = 63;

/**
 * A name as AntelopeJS Cloud stores it: accents folded, lowercase letters and
 * digits, runs of anything else turned into one dash, none at either end,
 * and no longer than a DNS label. Empty when the name carries no usable
 * character.
 */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(DIACRITICS, "")
    .toLowerCase()
    .replace(NON_SLUG_CHARACTERS, "-")
    .replace(DASH_RUNS, "-")
    .replace(EDGE_DASHES, "")
    .slice(0, MAX_DNS_LABEL_LENGTH)
    .replace(EDGE_DASHES, "");
}
