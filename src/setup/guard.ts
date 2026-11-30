import { readCloud } from "../connection/cloud";
import { isManaged, readConnection } from "../connection/current";
import { logDecision } from "../log";
import { readPublishedRepository } from "../connection/repository";
import { environmentLabel } from "../environments/pipeline";
import { environmentIncomplete, type Refusal } from "../git/refusal";
import { SETUP_PAGE_SLUG } from "../pages/slugs";
import {
  blocking,
  lackSentence,
  lacksSummary,
  readEnvironmentLacks,
  readExpected,
} from "./lacks";

const FIRST_RUN_SETUP = "First-run setup";

/**
 * Why a publish to the environment `name` must not push yet: a project that
 * AntelopeJS Cloud manages, whose environment lacks a service, a database or
 * a variable the plan puts there, would build a version that crashes or
 * answers nothing. `null` when the environment holds all of it, when
 * AntelopeJS Cloud did not answer, and for any project this module does not
 * fill.
 */
export async function incompleteRefusal(
  tenantId: string,
  name: string,
): Promise<Refusal | null> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected" || !isManaged(stored)) return null;
  const { remote } = await readPublishedRepository();
  if (!remote?.webUrl) return null;
  const expected = await readExpected(remote.label);
  const read = await readCloud(stored, async (api) => {
    const environments = await api.environments.list(stored.projectId);
    const environment = environments.find((one) => one.name === name);
    return environment
      ? readEnvironmentLacks(api, stored.projectId, environment.id, expected)
      : [];
  });
  if (read.kind !== "ok") return null;
  const blocked = blocking(read.value);
  const lacks = blocked.map(lackSentence);
  logDecision(
    lacks.length === 0
      ? `publish ${name}: allowed, it lacks nothing that stops it`
      : `publish ${name}: refused, it lacks ${lacks.length} that stop it`,
  );
  if (lacks.length === 0) return null;
  return environmentIncomplete(
    name,
    `${environmentLabel(name)} cannot start yet: it lacks ${lacksSummary(blocked)}. Nothing was pushed. Open ${FIRST_RUN_SETUP} and apply the plan: it creates what is missing.`,
    lacks,
    { label: FIRST_RUN_SETUP, to: SETUP_PAGE_SLUG },
  );
}
