import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import { moduleKeysOf, type ProjectConfig } from "../variables/project-config";

/** The module that keeps the files a project stores on its app's own disk. */
export const FILE_STORAGE_PACKAGE = "@antelopejs/file-storage-local";

/**
 * What the app of a project keeps its files on, as its `antelope.config.ts`
 * says: nothing of its own (`none`), or the folder `@antelopejs/file-storage-local`
 * writes to (`local_disk`), which must sit on a persistent, writable disk for
 * the app to start in production. `key` is the `envOverrides` variable that
 * feeds its `storagePath`, `null` when none does.
 */
export type AppStorage =
  | { readonly kind: "none" }
  | { readonly kind: "local_disk"; readonly key: string | null };

/** What the app of a project with this config keeps its files on. */
export function appStorageOf(config: ProjectConfig): AppStorage {
  const moduleKeys = moduleKeysOf(config, FILE_STORAGE_PACKAGE);
  if (moduleKeys.length === 0) return { kind: "none" };
  const fed = new Set(
    moduleKeys.map((moduleKey) => `modules.${moduleKey}.config.storagePath`),
  );
  const [key] = Object.entries(config.envOverrides).flatMap(([name, paths]) =>
    paths.some((path) => fed.has(path)) ? [name] : [],
  );
  return { kind: "local_disk", key: key ?? null };
}

/** What points the files of the app at a folder: its `envOverrides` variable, or the option it would feed. */
function storageTarget(key: string | null): string {
  return (
    key ??
    `the storagePath of ${FILE_STORAGE_PACKAGE}, through an envOverrides variable,`
  );
}

/** What an applied plan says of an app that still needs a volume for its files. */
export function storageNote(key: string | null): string {
  return `The app can't start yet: ${FILE_STORAGE_PACKAGE} needs a persistent, writable volume for its files. Add a volume to the app in its service settings on AntelopeJS Cloud, then set ${storageTarget(key)} to a folder on it.`;
}

/** The plan's line for an app that keeps its files on its disk. */
export function storageItem(key: string | null): KeyValueListItem {
  return {
    id: "storage",
    label: "Storage",
    value: "Needs a volume",
    type: "status",
    tone: "warning",
    detail: `${FILE_STORAGE_PACKAGE} keeps uploaded files on the app's disk, and the app can't start in production until they go to a persistent, writable volume. The plan doesn't add one: add a volume to the app in its service settings on AntelopeJS Cloud, then set ${storageTarget(key)} to a folder on it.`,
  };
}
