import {
  BasicDataModel,
  Field,
  GetModel,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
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

const appliedSchema = z.object({ at: z.date(), projectId: z.string() });

/** When the plan was last applied, and the project it put online. */
export type Applied = z.infer<typeof appliedSchema>;

const creatingSchema = z.object({
  slug: z.string(),
  runs: z.number().int().nonnegative(),
});

/**
 * The new project runs of apply asked AntelopeJS Cloud to create for this
 * plan. `runs` counts the runs whose creation may have made it: those that
 * wait for their answer, and those whose answer was the project or was lost.
 */
export type Creating = z.infer<typeof creatingSchema>;

const setupSchema = z.object({
  _id: z.string(),
  project: projectDraftSchema,
  environments: z.array(extraStageSchema).default([]),
  applied: appliedSchema.nullable().default(null),
  notOnPlan: z.array(extraStageSchema),
  creating: creatingSchema.nullable().default(null),
  repositoryNotVisible: z.boolean().default(false),
});

/**
 * The first-run setup of one DMS workspace (tenant), whose id is `_id`:
 * what the owner chose, nothing of which exists on AntelopeJS Cloud before the
 * plan is applied. `applied` is `null` until then. `notOnPlan` lists the
 * chosen stages the plan refused at the last apply. `creating` is `null`
 * while no run of apply that may have made the new project counts.
 * `repositoryNotVisible` says the last apply stopped because AntelopeJS Cloud
 * cannot see the repository, until an apply gets past it or the project
 * changes.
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

  @Field({ slug: "string", runs: "number" })
  declare creating: Creating | null;

  @Field("boolean")
  declare repositoryNotVisible: boolean;
}

/** Reads and writes the first-run setup of each tenant. */
export class SetupModel extends BasicDataModel(SetupRow, SETUPS_TABLE) {
  /** The tenant's setup, or `undefined` when it chose nothing yet. */
  async read(tenantId: string): Promise<StoredSetup | undefined> {
    const row: unknown = await this.table.get(tenantId);
    return row ? setupSchema.parse(row) : undefined;
  }

  /**
   * Stores the project the setup puts online, keeping the stages chosen. The
   * plan changes with it, so it reads as not applied, and no apply has asked
   * for its project yet.
   */
  async chooseProject(tenantId: string, project: ProjectDraft): Promise<void> {
    await this.table.insert(
      {
        _id: tenantId,
        project,
        applied: null,
        notOnPlan: [],
        creating: null,
        repositoryNotVisible: false,
      },
      { conflict: "update" },
    );
  }

  /**
   * Counts a run of apply that is about to ask AntelopeJS Cloud for the new
   * project `slug`, while the plan names it.
   *
   * @returns Whether it counted the run: `false` once the plan names another
   * project.
   */
  async recordCreation(tenantId: string, slug: string): Promise<boolean> {
    const first = await this.table
      .filter((row) =>
        row
          .key("_id")
          .eq(tenantId)
          .and(row.key("project").key("kind").eq("new"))
          .and(row.key("project").key("slug").eq(slug))
          .and(row.key("creating").eq(null)),
      )
      .update({ creating: { slug, runs: 1 } });
    if (first > 0) return true;
    const another = await this.table
      .filter((row) =>
        row
          .key("_id")
          .eq(tenantId)
          .and(row.key("project").key("kind").eq("new"))
          .and(row.key("project").key("slug").eq(slug))
          .and(row.key("creating").key("slug").eq(slug)),
      )
      .update((row) => ({
        creating: { slug, runs: row.key("creating").key("runs").add(1) },
      }));
    if (another > 0) return true;
    const { project } = (await this.read(tenantId)) ?? {};
    return project?.kind === "new" && project.slug === slug
      ? this.recordCreation(tenantId, slug)
      : false;
  }

  /**
   * Stops counting a run whose creation of the new project `slug` did not
   * make it: AntelopeJS Cloud refused it, or the project with that slug is not
   * this plan's. The record goes once it counts no run.
   */
  async forgetCreation(tenantId: string, slug: string): Promise<void> {
    await this.table
      .filter((row) =>
        row
          .key("_id")
          .eq(tenantId)
          .and(row.key("creating").key("slug").eq(slug))
          .and(row.key("creating").key("runs").gt(0)),
      )
      .update((row) => ({
        creating: { slug, runs: row.key("creating").key("runs").sub(1) },
      }));
    await this.table
      .filter((row) =>
        row
          .key("_id")
          .eq(tenantId)
          .and(row.key("creating").key("slug").eq(slug))
          .and(row.key("creating").key("runs").le(0)),
      )
      .update({ creating: null });
  }

  /**
   * Forgets the runs counted for a new project once the connection publishes
   * a project or stops publishing one: no later run can be the one that
   * created it.
   */
  async clearCreation(tenantId: string): Promise<void> {
    await this.table
      .filter((row) =>
        row.key("_id").eq(tenantId).and(row.key("creating").ne(null)),
      )
      .update({ creating: null });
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
    await this.table.get(tenantId).update({
      environments: EXTRA_STAGES.filter((stage) =>
        environments.includes(stage),
      ),
      applied: null,
      notOnPlan: [],
    });
    return true;
  }

  /** Records the plan as applied, to which project, and the stages it refused. */
  async markApplied(
    tenantId: string,
    applied: Applied,
    notOnPlan: readonly ExtraStage[],
  ): Promise<void> {
    await this.table
      .get(tenantId)
      .update({ applied, notOnPlan: [...notOnPlan] });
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
    await this.table.get(tenantId).update({ repositoryNotVisible });
  }
}

/** The setup model of the module's schema. */
export function setups(): SetupModel {
  return GetModel(SetupModel);
}
