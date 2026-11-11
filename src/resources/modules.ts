import {
  ListModuleDeclarations,
  type ModuleDeclaration,
} from "@antelopejs/interface-core/modules";

/**
 * What the running project's `antelope.config.ts` runs: the npm packages that
 * decide the plan, and the modules that run inside the app service only.
 */
export interface ProjectModules {
  /** The npm package of each enabled module with a `package` source: sorted, once each. */
  readonly packages: readonly string[];
  /** The key of each enabled module with a local or git source: sorted. */
  readonly inApp: readonly string[];
}

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

/**
 * Sorts a project's module declarations into the packages AntelopeJS Cloud
 * plans for and the modules that run inside the app. A disabled module runs
 * nothing, so it is in neither.
 */
export function projectModulesOf(
  declarations: Readonly<Record<string, ModuleDeclaration>>,
): ProjectModules {
  const packages = new Set<string>();
  const inApp = new Set<string>();
  for (const [key, declaration] of Object.entries(declarations)) {
    if (declaration.disabled === true) continue;
    const { source } = declaration;
    if (source?.type === "package") packages.add(source.package);
    else inApp.add(key);
  }
  return {
    packages: [...packages].sort(byName),
    inApp: [...inApp].sort(byName),
  };
}

/**
 * Reads the top-level `modules` of the running project's `antelope.config.ts`.
 *
 * @throws When the running project has no configuration file to read.
 */
export async function readProjectModules(): Promise<ProjectModules> {
  return projectModulesOf(await ListModuleDeclarations());
}
