import type { KeyValueListItem } from "@antelopejs/interface-dms/base/key-value-list";
import { moduleKeysOf, type ProjectConfig } from "../variables/project-config";
import { environmentLabel } from "../environments/pipeline";
import type { StorageItem } from "./rollout";
import { FILES_VOLUME } from "./volume";

/** The module that keeps the files a project stores in a folder of its app. */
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

/** What an applied plan says of the volumes it could not give, in sentences. */
export function notesOf(items: readonly StorageItem[]): string[] {
  return items.flatMap((item) => {
    if (item.outcome === "no_variable") return [NO_VARIABLE];
    return item.outcome === "not_one_app"
      ? [
          `${environmentLabel(item.name)} runs no app service or several, so no app got a volume for its files. Add a volume to its app in the service settings on AntelopeJS Cloud, then set ${targetOf(item.key)} to a folder on it.`,
        ]
      : [];
  });
}

const VOLUME_CEILINGS: ReadonlyMap<string, string> = new Map([
  [
    "cloud.errors.limits.volumes_per_workspace",
    "The workspace holds as many volumes as its plan allows: free one in AntelopeJS Cloud or change plans, then apply the plan again.",
  ],
  [
    "cloud.errors.limits.volume_size_bytes",
    "The workspace's plan allows no volume of that size: change plans, then apply the plan again.",
  ],
]);

const TIER_REFUSAL = "cloud.errors.settings.tier.";
const LIMIT_REFUSAL = "cloud.errors.limits.";

/**
 * Which ceiling of the workspace's plan AntelopeJS Cloud named when it
 * refused the app's volume with `code`, in a sentence; `null` when it named
 * none. The app cannot start without the volume: AntelopeJS Cloud runs it on
 * a read-only root filesystem.
 */
export function volumeRefusalText(code: string | null): string | null {
  if (code === null) return null;
  if (code.startsWith(TIER_REFUSAL)) {
    return "The workspace's plan includes no volumes: change plans, then apply the plan again.";
  }
  const ceiling = VOLUME_CEILINGS.get(code);
  if (ceiling !== undefined) return ceiling;
  return code.startsWith(LIMIT_REFUSAL)
    ? "A limit of the workspace's plan refuses the volume: change plans, then apply the plan again."
    : null;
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
