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

function child(node: NavigationNode, id: string): NavigationNode {
  return navigationNodeSchema.parse(node.children.get(id));
}

function orderedChildren(node: NavigationNode): NavigationNode[] {
  return node.childrenOrders.map((id) => child(node, id));
}

/** The module's sidebar, read from `/dms/sitelayout` as the given user sees it. */
export async function readModuleSidebar(
  token: string,
): Promise<SidebarGroup[]> {
  const layout = await readJson(
    "/dms/sitelayout",
    z.object({ siteLayoutTree: navigationNodeSchema }),
    token,
  );
  const moduleRoot = MODULE_PATH.reduce(child, layout.siteLayoutTree);
  return orderedChildren(moduleRoot).map((group) => ({
    label: group.displayName,
    pages: orderedChildren(group).map((page) => ({
      label: page.displayName,
      icon: page.icon,
      slug: page.fullSlug,
    })),
  }));
}
