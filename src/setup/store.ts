import {
  BasicDataModel,
  Field,
  GetModel,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SCHEMA_NAME } from "../connection/store";

const SETUPS_TABLE = "setups";

/** The stages the first-run setup may add beside Production, in pipeline order. */
export const EXTRA_STAGES = ["preview", "staging"] as const;

/** A stage the first-run setup may add beside Production. */
export type ExtraStage = (typeof EXTRA_STAGES)[number];

const extraStageSchema = z.enum(EXTRA_STAGES);

const projectDraftSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), slug: z.string(), region: z.string() }),
  z.object({ kind: z.literal("existing"), projectId: z.string() }),
]);

/**
 * The project the first-run setup puts online: one to create with its slug
 * and region, or one the workspace has.
 */
export type ProjectDraft = z.infer<typeof projectDraftSchema>;

/** The plan to publish the project the workspace has, whose id is `projectId`. */
export function existingDraft(projectId: string): ProjectDraft {
  return { kind: "existing", projectId };
}

/** A planned project that the first apply creates. */
export type NewProjectDraft = Extract<ProjectDraft, { kind: "new" }>;

const appliedSchema = z.object({ at: z.date(), projectId: z.string() });

/** When the plan was last applied, and the project it put online. */
export type Applied = z.infer<typeof appliedSchema>;

const failureSchema = z.object({
  step: z.string(),
  name: z.string(),
  status: z
    .number()
    .nullable()
    .transform((status) => (status === 0 ? null : status)),
  code: z
    .string()
    .nullable()
    .transform((code) => (code === "" ? null : code)),
});

/**
 * A step of the last apply that AntelopeJS Cloud did not accept: the step, the
 * environment it was for, and the HTTP status and error code it answered,
 * `null` where it sent none. A row an earlier version stored with `0` or an
 * empty code, for an answer it did not have, reads as `null` too.
 */
export type StoredFailure = z.infer<typeof failureSchema>;

const setupSchema = z.object({
  _id: z.string(),
  project: projectDraftSchema,
  environments: z.array(extraStageSchema).default([]),
  applied: appliedSchema.nullable().default(null),
  notOnPlan: z.array(extraStageSchema),
  creationKey: z.string().nullable().default(null),
  repositoryNotVisible: z.boolean().default(false),
  failures: z.array(failureSchema).default([]),
  noVolume: z.array(z.string()).default([]),
});

/**
 * The first-run setup of one DMS workspace (tenant), whose id is `_id`:
 * what the owner chose, nothing of which exists on AntelopeJS Cloud before the
 * plan is applied. `applied` is `null` until then. `notOnPlan` lists the
 * chosen stages the plan refused at the last apply. `creationKey` is the
 * `Idempotency-Key` every run of apply sends to create the planned new
 * project, `null` until the first run asks for it and again once the plan or
 * the published project changes. `repositoryNotVisible` says the last apply
 * stopped because AntelopeJS Cloud cannot see the repository, until an apply
 * gets past it or the project changes. `noVolume` names the environments
 * whose app the workspace's plan gave no volume at the last apply: they keep
 * its files on the app's own disk.
 */
export type StoredSetup = z.infer<typeof setupSchema>;

@RegisterTable(SETUPS_TABLE, SCHEMA_NAME)
class SetupRow extends Table {
  @Field({
    kind: "string",
    slug: "string",
    region: "string",
    projectId: "string",
  })
  declare project: {
    kind: ProjectDraft["kind"];
    slug?: string;
    region?: string;
    projectId?: string;
  };

  @Field(["string"])
  declare environments: ExtraStage[];

  @Field({ at: "date", projectId: "string" })
  declare applied: Applied | null;

  @Field(["string"])
  declare notOnPlan: ExtraStage[];

  @Field("string")
  declare creationKey: string | null;

  @Field("boolean")
  declare repositoryNotVisible: boolean;

  @Field([{ step: "string", name: "string", status: "number", code: "string" }])
  declare failures: StoredFailure[];

  @Field(["string"])
  declare noVolume: string[];
}

/** Reads and writes the first-run setup of each tenant. */
export class SetupModel extends BasicDataModel(SetupRow, SETUPS_TABLE) {
  /** The tenant's setup, or `undefined` when it chose nothing yet. */
  async read(tenantId: string): Promise<StoredSetup | undefined> {
    const row: unknown = await this.table.get(tenantId).run();
    return row ? setupSchema.parse(row) : undefined;
  }

  /**
   * Stores the project the setup puts online, keeping the stages chosen. The
   * plan changes with it, so it reads as not applied, and no apply has asked
   * for its project yet.
   */
  async chooseProject(tenantId: string, project: ProjectDraft): Promise<void> {
    await this.table
      .insert(
        {
          _id: tenantId,
          project,
          applied: null,
          notOnPlan: [],
          creationKey: null,
          repositoryNotVisible: false,
          failures: [],
          noVolume: [],
        },
        { conflict: "update" },
      )
      .run();
  }

  /**
   * The `Idempotency-Key` that creates the new project the plan names: the
   * first run of apply stores a fresh one, and every later run reads the same,
   * so AntelopeJS Cloud answers them all with the one project it created.
   *
   * @returns The key, or `undefined` once the plan names another project.
   */
  async creationKey(
    tenantId: string,
    { slug, region }: NewProjectDraft,
  ): Promise<string | undefined> {
    await this.table
      .filter((row) =>
        row
          .key("_id")
          .eq(tenantId)
          .and(row.key("project").key("kind").eq("new"))
          .and(row.key("project").key("slug").eq(slug))
          .and(row.key("project").key("region").eq(region))
          .and(row.key("creationKey").default(null).eq(null)),
      )
      .update({ creationKey: randomUUID() })
      .run();
    const stored = await this.read(tenantId);
    return stored?.project.kind === "new" &&
      stored.project.slug === slug &&
      stored.project.region === region
      ? (stored.creationKey ?? undefined)
      : undefined;
  }

  /**
   * Forgets the plan's creation key once the connection publishes a project
   * or stops publishing one: a later run of apply asks for a new project.
   */
  async clearCreation(tenantId: string): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("creationKey").ne(null)),
      )
      .update({ creationKey: null })
      .run();
  }

  /**
   * Stores the stages the setup adds beside Production, in pipeline order.
   * The plan changes with them, so it reads as not applied.
   *
   * @returns Whether they were stored: `false` while no project is chosen.
   */
  async chooseEnvironments(
    tenantId: string,
    environments: readonly ExtraStage[],
  ): Promise<boolean> {
    if (!(await this.read(tenantId))) return false;
    await this.table
      .get(tenantId)
      .update({
        environments: EXTRA_STAGES.filter((stage) =>
          environments.includes(stage),
        ),
        applied: null,
        notOnPlan: [],
        failures: [],
        noVolume: [],
      })
      .run();
    return true;
  }

  /**
   * Records the plan as applied, to which project, the stages it refused, the
   * steps AntelopeJS Cloud did not accept, and the environments whose app its
   * plan gave no volume.
   */
  async markApplied(
    tenantId: string,
    applied: Applied,
    notOnPlan: readonly ExtraStage[],
    failures: readonly StoredFailure[],
    noVolume: readonly string[],
  ): Promise<void> {
    await this.table
      .get(tenantId)
      .update({
        applied,
        notOnPlan: [...notOnPlan],
        failures: [...failures],
        noVolume: [...noVolume],
      })
      .run();
  }

  /**
   * Records whether the last apply stopped because AntelopeJS Cloud cannot
   * see the repository, so the page keeps saying what to do once the answer
   * of that apply is gone from the screen.
   */
  async markRepositoryNotVisible(
    tenantId: string,
    repositoryNotVisible: boolean,
  ): Promise<void> {
    await this.table.get(tenantId).update({ repositoryNotVisible }).run();
  }
}

/** The setup model of the module's schema. */
export function setups(): SetupModel {
  return GetModel(SetupModel);
}
