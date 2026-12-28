import { setTimeout as delay } from "node:timers/promises";
import { pageRoutePath } from "@antelopejs/interface-dms/page";
import { z } from "zod";
import { callApi, ownerToken } from "./api";

const CHANGES_PAGE = "/modules/antelope-cloud/changes";
const JOB_POLL_MS = 50;
const JOB_WAIT_MS = 15_000;

/** The route that answers the unpublished changes. */
export const SUMMARY_PATH = pageRoutePath(CHANGES_PAGE, "/summary");

/** The route that starts a publish and answers the latest one. */
export const PUBLISH_PATH = pageRoutePath(CHANGES_PAGE, "/publish");

const changedFileSchema = z.object({
  kind: z.enum(["added", "modified", "deleted"]),
  path: z.string(),
  additions: z.number().nullable(),
  deletions: z.number().nullable(),
});

const versionSchema = z.object({
  number: z.number(),
  tag: z.string(),
  name: z.string(),
});

const refusalSchema = z.object({
  code: z.string(),
  message: z.string(),
  field: z.string().optional(),
  branch: z.string().optional(),
});

const stepSchema = z.object({
  id: z.string(),
  state: z.string(),
  title: z.string(),
  detail: z.string(),
  log: z.string(),
});

const jobSchema = z.object({
  id: z.string(),
  status: z.enum(["running", "succeeded", "failed"]),
  version: versionSchema,
  environment: z.string(),
  steps: z.array(stepSchema),
  failure: z
    .object({
      step: z.string(),
      message: z.string(),
      origin: z.array(z.object({ ref: z.string(), reached: z.boolean() })),
    })
    .nullable(),
  commit: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});

const environmentSchema = z.object({
  name: z.string(),
  branch: z.string(),
  commit: z.string().nullable(),
  version: z.number().nullable(),
});

const summarySchema = z.object({
  ready: z.boolean(),
  refusal: refusalSchema.nullable(),
  branch: z.string().nullable(),
  since: versionSchema.nullable(),
  pending: versionSchema.nullable(),
  files: z.array(changedFileSchema),
  totals: z.object({
    files: z.number(),
    additions: z.number(),
    deletions: z.number(),
  }),
  nextVersion: z.object({ number: z.number(), tag: z.string() }),
  environments: z.array(environmentSchema),
  job: jobSchema.nullable(),
});

const chipSummarySchema = summarySchema.extend({
  environments: z.array(environmentSchema).nullable(),
});

/** A changed file as the routes answer it. */
export type ChangedFileAnswer = z.infer<typeof changedFileSchema>;

/** A publish as the routes answer it. */
export type JobAnswer = z.infer<typeof jobSchema>;

/** The unpublished changes as the summary route answers them. */
export type SummaryAnswer = z.infer<typeof summarySchema>;

type ChipSummaryAnswer = z.infer<typeof chipSummarySchema>;

/** A refusal as the routes answer it. */
export type RefusalAnswer = z.infer<typeof refusalSchema>;

/** What a publish request answered: its status and its job or refusal. */
export interface PublishResponse {
  status: number;
  job: JobAnswer | null;
  refusal: RefusalAnswer | null;
}

/** A publish request the owner would send from the form. */
export const PUBLISH_REQUEST = {
  message: "Add quote request detail page",
  versionName: "v2.16 · Quote requests",
  releaseNotes: "Sales reps review quotes.\n\n# Kept as written",
  environment: "preview",
};

async function readSummaryAs<T>(
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const response = await callApi(path, await ownerToken());
  if (!response.ok) throw new Error(`Summary answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Reads the unpublished changes as the owner. */
export function readSummary(): Promise<SummaryAnswer> {
  return readSummaryAs(SUMMARY_PATH, summarySchema);
}

/** Reads the unpublished changes as the publish chip polls them, without the environments. */
export function readChipSummary(): Promise<ChipSummaryAnswer> {
  return readSummaryAs(`${SUMMARY_PATH}?environments=none`, chipSummarySchema);
}

/** Sends a publish request, as the owner unless another token is given. */
export async function requestPublish(
  body: Record<string, string>,
  token?: string,
): Promise<PublishResponse> {
  const response = await callApi(
    PUBLISH_PATH,
    token ?? (await ownerToken()),
    body,
  );
  const answer = z
    .object({ job: jobSchema.optional(), refusal: refusalSchema.optional() })
    .catch({})
    .parse(await response.json().catch(() => null));
  return {
    status: response.status,
    job: answer.job ?? null,
    refusal: answer.refusal ?? null,
  };
}

/** Waits for the latest publish to end and answers it. */
export async function waitForJob(): Promise<JobAnswer> {
  const deadline = Date.now() + JOB_WAIT_MS;
  while (Date.now() < deadline) {
    const response = await callApi(PUBLISH_PATH, await ownerToken());
    const { job } = z
      .object({ job: jobSchema.nullable() })
      .parse(await response.json());
    if (job && job.status !== "running") return job;
    await delay(JOB_POLL_MS);
  }
  throw new Error(`No publish ended within ${JOB_WAIT_MS} ms`);
}

/** Publishes as the owner, expects the publish to start, and waits for it to end. */
export async function publishAndWait(
  body: Record<string, string> = PUBLISH_REQUEST,
): Promise<JobAnswer> {
  const started = await requestPublish(body);
  if (started.status !== 202) {
    throw new Error(
      `Publish answered ${started.status}: ${started.refusal?.message ?? ""}`,
    );
  }
  return waitForJob();
}

/** The state of each step of a publish, by step id. */
export function stepStates(job: JobAnswer): Record<string, string> {
  return Object.fromEntries(job.steps.map(({ id, state }) => [id, state]));
}
