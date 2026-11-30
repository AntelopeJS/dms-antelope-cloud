import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import { moduleKeysOf, type ProjectConfig } from "../variables/project-config";
import { environmentLabel } from "../environments/pipeline";
import type { StorageItem } from "./rollout";
import { FILES_VOLUME } from "./volume";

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

const MOUNT_PATH = FILES_VOLUME.mountPath;

const NO_VARIABLE = `No envOverrides variable feeds the storagePath of ${FILE_STORAGE_PACKAGE}, so the app's files can't go to its volume at ${MOUNT_PATH}, and the app can't start in production. Add one, such as FILE_STORAGE_PATH, then set it on the Variables page.`;

/**
 * What an applied plan says of the app's files whatever the apply did: that
 * no variable points them at the app's volume, when none does.
 */
export function plannedNotes(storage: AppStorage | null): string[] {
  return storage?.kind === "local_disk" && storage.key === null
    ? [NO_VARIABLE]
    : [];
}

/** The variable that points the app's files at a folder, or the option it would feed. */
function targetOf(key: string | null): string {
  return key ?? `the storagePath of ${FILE_STORAGE_PACKAGE}`;
}

/**
 * What an applied plan says of an environment whose app got no volume: its
 * plan holds no more (`not_on_plan`), or it runs no app service or several,
 * so none can be told to be the app (`not_one_app`).
 */
function noVolumeNote(
  environment: string,
  outcome: "not_on_plan" | "not_one_app",
  key: string | null,
): string {
  const target = targetOf(key);
  return outcome === "not_on_plan"
    ? `The app of ${environment} has no volume for its files: your plan includes no more. It starts on its own disk, so its files are not kept across deployments. Free a volume or change plans, then apply the plan again to give it one.`
    : `${environment} runs no app service or several, so no app got a volume for its files. Add a volume to its app in the service settings on AntelopeJS Cloud, then set ${target} to a folder on it.`;
}

/**
 * What the page says once the last apply could give the app of these
 * environments no volume: it starts on its own disk and loses its files at
 * each deployment.
 */
export function noVolumeNotes(environments: readonly string[]): string[] {
  return environments.map((name) =>
    noVolumeNote(environmentLabel(name), "not_on_plan", null),
  );
}

/** What an applied plan says of the volumes it could not give, in sentences. */
export function notesOf(items: readonly StorageItem[]): string[] {
  return items.flatMap((item) => {
    if (item.outcome === "no_variable") return [NO_VARIABLE];
    return item.outcome === "not_on_plan" || item.outcome === "not_one_app"
      ? [noVolumeNote(environmentLabel(item.name), item.outcome, item.key)]
      : [];
  });
}

/** The plan's line for an app that keeps its files on its disk. */
export function storageItem(key: string | null): KeyValueListItem {
  if (key === null) {
    return {
      id: "storage",
      label: "Storage",
      value: "No variable for its folder",
      type: "status",
      tone: "warning",
      detail: NO_VARIABLE,
    };
  }
  return {
    id: "storage",
    label: "Storage",
    value: `Volume at ${MOUNT_PATH}`,
    type: "mono",
    detail: `A persistent volume on the app of each environment, for the files ${FILE_STORAGE_PACKAGE} keeps: the app runs one instance with it. The Variables page then sets ${key} to it.`,
  };
}
