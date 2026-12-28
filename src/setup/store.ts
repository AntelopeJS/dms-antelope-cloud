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

const stageCopySchema = z.object({ projectId: z.string(), stage: z.string() });

/** A stage an apply copies from Production, in the project whose id is `projectId`. */
export type StageCopy = z.infer<typeof stageCopySchema>;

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

/**
 * A field that a row may lack, as one an earlier write left out: MongoDB
 * reads it as absent and PostgreSQL as `null`, and both read as `fallback`.
 */
function unwritten<T extends z.ZodTypeAny>(
  schema: T,
  fallback: z.input<T> & z.output<T>,
) {
  return z.preprocess((value) => value ?? undefined, schema.default(fallback));
}

const setupSchema = z.object({
  _id: z.string(),
  project: projectDraftSchema,
  environments: unwritten(z.array(extraStageSchema), []),
  applied: appliedSchema.nullable().default(null),
  notOnPlan: z.array(extraStageSchema),
  creationKey: z.string().nullable().default(null),
  repositoryNotVisible: unwritten(z.boolean(), false),
  failures: unwritten(z.array(failureSchema), []),
  unfinishedCopies: unwritten(z.array(stageCopySchema), []),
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
 * gets past it or the project changes. `unfinishedCopies` lists the stages
 * an apply started to copy and has not seen get secrets of their own yet.
 */
export type StoredSetup = z.infer<typeof setupSchema>;

@RegisterTable(SETUPS_TABLE, SCHEMA_NAME)
export class SetupRow extends Table {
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

  @Field([{ projectId: "string", stage: "string" }])
  declare unfinishedCopies: StageCopy[];
}

function isSameCopy(left: StageCopy, right: StageCopy): boolean {
  return left.projectId === right.projectId && left.stage === right.stage;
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
      })
      .run();
    return true;
  }

  /**
   * Records the plan as applied, to which project, the stages it refused and
   * the steps AntelopeJS Cloud did not accept. A plan whose stages are no
   * longer `environments`, those the apply read, stays not applied.
   */
  async markApplied(
    tenantId: string,
    environments: readonly ExtraStage[],
    applied: Applied,
    notOnPlan: readonly ExtraStage[],
    failures: readonly StoredFailure[],
  ): Promise<void> {
    const planned = (await this.read(tenantId))?.environments ?? [];
    if (planned.join() !== environments.join()) return;
    await this.table
      .get(tenantId)
      .update({
        applied,
        notOnPlan: [...notOnPlan],
        failures: [...failures],
      })
      .run();
  }

  /** Whether an apply started this copy and has not seen it get secrets of its own. */
  async isCopyUnfinished(tenantId: string, copy: StageCopy): Promise<boolean> {
    const copies = (await this.read(tenantId))?.unfinishedCopies ?? [];
    return copies.some((one) => isSameCopy(one, copy));
  }

  /** Records that an apply starts this copy, or that its secrets are its own. */
  async markCopyUnfinished(
    tenantId: string,
    copy: StageCopy,
    isUnfinished: boolean,
  ): Promise<void> {
    const copies = (await this.read(tenantId))?.unfinishedCopies ?? [];
    const others = copies.filter((one) => !isSameCopy(one, copy));
    await this.table
      .get(tenantId)
      .update({ unfinishedCopies: isUnfinished ? [...others, copy] : others })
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
