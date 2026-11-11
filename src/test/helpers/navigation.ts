import { z } from "zod";
import { readJson } from "./api";

const MODULE_PATH = ["modules", "antelope-cloud"];

const navigationNodeSchema = z.object({
  displayName: z.string(),
  fullSlug: z.string(),
  icon: z.string().optional(),
  childrenOrders: z.array(z.string()),
  children: z
    .record(z.unknown())
    .transform((children) => new Map(Object.entries(children))),
});

type NavigationNode = z.infer<typeof navigationNodeSchema>;

/** A page of the module's sidebar as the dashboard receives it. */
export interface SidebarPage {
  label: string;
  icon: string | undefined;
  slug: string;
}

/** A group of the module's sidebar as the dashboard receives it. */
export interface SidebarGroup {
  label: string;
  pages: SidebarPage[];
}

/** The module's entry in the sidebar and its groups. */
export interface ModuleSidebar {
  label: string;
  icon: string | undefined;
  groups: SidebarGroup[];
}

function child(node: NavigationNode, id: string): NavigationNode {
  return navigationNodeSchema.parse(node.children.get(id));
}

function orderedChildren(node: NavigationNode): NavigationNode[] {
  return node.childrenOrders.map((id) => child(node, id));
}

const registeredPageSchema = z.object({
  displayName: z.string(),
  hidden: z.boolean().optional(),
  parentSlug: z.string().optional(),
});

/** A page the DMS registered, listed in the sidebar or not. */
export type RegisteredPage = z.infer<typeof registeredPageSchema>;

/**
 * Every page the DMS registered, by full slug, read from `/dms/sitelayout`
 * as the given user sees it.
 */
export async function readRegisteredPages(
  token: string,
): Promise<Map<string, RegisteredPage>> {
  const layout = await readJson(
    "/dms/sitelayout",
    z.object({
      siteLayout: z.object({ pages: z.record(registeredPageSchema) }),
    }),
    token,
  );
  return new Map(Object.entries(layout.siteLayout.pages));
}

/** The module's sidebar, read from `/dms/sitelayout` as the given user sees it. */
export async function readModuleSidebar(token: string): Promise<ModuleSidebar> {
  const layout = await readJson(
    "/dms/sitelayout",
    z.object({ siteLayoutTree: navigationNodeSchema }),
    token,
  );
  const moduleRoot = MODULE_PATH.reduce(child, layout.siteLayoutTree);
  return {
    label: moduleRoot.displayName,
    icon: moduleRoot.icon,
    groups: orderedChildren(moduleRoot).map((group) => ({
      label: group.displayName,
      pages: orderedChildren(group).map((page) => ({
        label: page.displayName,
        icon: page.icon,
        slug: page.fullSlug,
      })),
    })),
  };
}
