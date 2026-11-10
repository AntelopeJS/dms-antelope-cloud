import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const ENGLISH_CATALOG = join(
  __dirname,
  "../../../frontend-vue/i18n/locales/antelope-cloud-en-GB.json",
);

const tableSchema = z.record(z.unknown());

/**
 * The English text the dashboard shows for a message the module sends, read
 * from the catalog its frontend ships: the message is an i18n key, with or
 * without its `$`. `undefined` when the catalog has no text for it, as for
 * prose, which the dashboard replaces with a generic error.
 */
export function englishText(message: string): string | undefined {
  let entry: unknown = JSON.parse(readFileSync(ENGLISH_CATALOG, "utf8"));
  for (const segment of message.replace(/^\$/, "").split(".")) {
    const table = tableSchema.safeParse(entry).data ?? {};
    entry = new Map(Object.entries(table)).get(segment);
  }
  return z.string().safeParse(entry).data;
}
