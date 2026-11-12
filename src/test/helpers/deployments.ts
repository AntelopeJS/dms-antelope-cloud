import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import type { MockCloud } from "../mock-cloud";
import type { MockDeployment } from "../mock-cloud-deployments";
import { callApi, ownerToken } from "./api";
import { postRoute, signIn } from "./connection";

const MODULE_SLUG = "/modules/antelope-cloud";

/** The project of the mock's workspace. */
export const PROJECT_ID = "prj-acme-shop";

/** The path of a route of the Deployments page, with its query. */
export function deploymentsPath(route: string, query = ""): string {
  return `${pageRoutePath(`${MODULE_SLUG}/deployments`, route)}${query}`;
}

/** The path of a route of one deployment's page. */
export function deploymentPath(id: string, route: string): string {
  return pageRoutePath(`${MODULE_SLUG}/deployment/${id}`, route);
}

/** The path of a route of the Logs page, with its query. */
export function logsPath(route: string, query = ""): string {
  return `${pageRoutePath(`${MODULE_SLUG}/logs`, route)}${query}`;
}

/** Signs the workspace in on the mock and chooses its project. */
export async function connectProject(mock: MockCloud): Promise<void> {
  await signIn(mock);
  const choose = await postRoute("/project", { projectId: PROJECT_ID });
  if (!choose.ok) throw new Error(`Choose project answered ${choose.status}`);
}

/** Reads a route as the owner: its status and its body, `null` when it sends none. */
export async function read(
  path: string,
): Promise<{ status: number; body: unknown }> {
  const response = await callApi(path, await ownerToken());
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? null : JSON.parse(text),
  };
}

/** Reads a route as the owner and parses its answer. */
export async function readAs<T>(
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const { status, body } = await read(path);
  if (status !== 200) throw new Error(`GET ${path} answered ${status}`);
  return schema.parse(body);
}

/** Posts to a route as the owner. */
export async function post(path: string): Promise<Response> {
  return callApi(path, await ownerToken(), {});
}

const rowSchema = z.object({
  id: z.string(),
  name: z.string(),
  source: z.string().nullable(),
  environment: z.string(),
  status: z.string(),
  statusTone: z.string(),
  trigger: z.string().nullable(),
  startedAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  href: z.string(),
  logsHref: z.string(),
});

/** A row of the Deployments table, with the fields the tests check. */
export type Row = z.infer<typeof rowSchema>;

/** The rows of the Deployments table for a list query such as `?filter_stage=is:failed`. */
export async function readRows(query = ""): Promise<Row[]> {
  const list = await readAs(
    deploymentsPath("/list", query),
    z.object({ results: z.array(rowSchema), total: z.number() }),
  );
  return list.results;
}

/** Each row as `environment name status`, the shape most tests compare. */
export function summaries(rows: readonly Row[]): string[] {
  return rows.map(({ environment, name, status }) =>
    [environment, name, status].join(" "),
  );
}

const itemsSchema = z.object({
  items: z.array(
    z.object({
      label: z.string(),
      value: z.string().nullable().optional(),
      detail: z.string().optional(),
    }),
  ),
});

/** The rows of one of a deployment's `KeyValueList` routes as `label: value`, a detail after ` · `. */
export async function readItems(id: string, route: string): Promise<string[]> {
  const { items } = await readAs(deploymentPath(id, route), itemsSchema);
  return items.map(({ label, value, detail }) =>
    [`${label}: ${value ?? ""}`, detail].filter(Boolean).join(" · "),
  );
}

const bannerSchema = z
  .object({
    tone: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    actions: z
      .array(
        z.object({
          label: z.string(),
          target: z.object({ url: z.string() }),
          confirm: z.object({ description: z.string() }).optional(),
        }),
      )
      .optional(),
  })
  .nullable();

/** A fetched banner of a deployment's page, `null` for none. */
export function readBanner(
  id: string,
  route: string,
): Promise<z.infer<typeof bannerSchema>> {
  return readAs(deploymentPath(id, route), bannerSchema);
}

const refusalSchema = z.object({ error: z.string(), message: z.string() });

/** The status and refusal key of a POST that may be refused. */
export async function refusalOf(
  response: Response,
): Promise<{ status: number; error: string | null }> {
  if (response.ok) return { status: response.status, error: null };
  const { error } = refusalSchema.parse(await response.json());
  return { status: response.status, error };
}

/**
 * `count` succeeded production deployments, numbered from 1, each one a
 * minute after the one before, each shipping a revision of both services.
 */
export function productionHistory(count: number): MockDeployment[] {
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    return {
      id: `dep-many-${number}`,
      number,
      environmentId: "env-production",
      status: "succeeded",
      trigger: "push",
      commit: String(number % 10).repeat(40),
      branch: "env/production",
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, number)).toISOString(),
      finishedAt: new Date(Date.UTC(2026, 0, 1, 0, number, 30)).toISOString(),
      revisions: [
        {
          serviceId: "svc-production-web",
          revisionId: `rev-web-${number}`,
          number,
        },
        {
          serviceId: "svc-production-worker",
          revisionId: `rev-worker-${number}`,
          number,
        },
      ],
    };
  });
}
