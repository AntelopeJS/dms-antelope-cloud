import { answerOf, answerText, callCloud } from "../connection/cloud";
import { isManaged, readConnection } from "../connection/current";
import { logDecision } from "../log";
import { readPublishedRepository } from "../connection/repository";
import { environmentLabel } from "../environments/pipeline";
import {
  environmentUnconfirmed,
  type Refusal,
  unknownEnvironment,
} from "../git/refusal";
import { SETUP_PAGE_SLUG } from "../pages/slugs";
import {
  blocking,
  readEnvironment,
  readExpected,
  readProjectNow,
} from "./lacks";
import { lackSentence, lacksSummary } from "./lacks-text";
import { servicesPlanOf } from "./rollout";
import { setups } from "./store";

const FIRST_RUN_SETUP = "First-run setup";

/**
 * Why a publish to the environment `name` must not push yet: a project whose
 * environments the plan fills, the one it creates or the one AntelopeJS
 * Cloud manages, whose environment lacks a service, a database or a variable
 * the plan puts there, would build a version that crashes or answers
 * nothing; so would one whose state AntelopeJS Cloud cannot confirm. A
 * refused read, an unreachable AntelopeJS Cloud and an environment it no
 * longer lists refuse too. `null` when the environment holds all of it, when
 * AntelopeJS Cloud refused the environment's token, which the pages already
 * show, and for a project whose services the plan keeps as they are.
 */
export async function incompleteRefusal(
  tenantId: string,
  name: string,
): Promise<Refusal | null> {
  const stored = await readConnection(tenantId);
  if (stored?.state !== "connected" || stored.projectId === null) {
    logDecision(`publish ${name}: not checked, no project is connected`);
    return null;
  }
  const setup = await setups().read(tenantId);
  if (servicesPlanOf(setup?.project, isManaged(stored)) === "keep") {
    logDecision(
      `publish ${name}: not checked, the plan keeps the services of the project it links`,
    );
    return null;
  }
  const { projectId } = stored;
  const { remote } = await readPublishedRepository();
  if (!remote?.webUrl) {
    logDecision(`publish ${name}: not checked, the project has no repository`);
    return null;
  }
  const expected = await readExpected(remote.label);
  const read = await callCloud(stored, async (api) => {
    const project = await readProjectNow(api, projectId);
    const environment = project.environments.find((one) => one.name === name);
    return environment
      ? readEnvironment(api, project, environment.id, expected)
      : null;
  });
  if (read.kind === "revoked") {
    logDecision(
      `publish ${name}: not checked, AntelopeJS Cloud refused the token`,
    );
    return null;
  }
  const label = environmentLabel(name);
  if (read.kind !== "ok") {
    const answer = answerOf(read);
    logDecision(
      `publish ${name}: refused, AntelopeJS Cloud could not confirm it can start: ${answerText(answer)}`,
    );
    return environmentUnconfirmed(name, label, answer);
  }
  if (read.value === null) {
    logDecision(`publish ${name}: refused, AntelopeJS Cloud does not list it`);
    return unknownEnvironment(name, label);
  }
  const blocked = blocking(read.value.lacks);
  const lacks = blocked.map(lackSentence);
  logDecision(
    lacks.length === 0
      ? `publish ${name}: allowed, it lacks nothing that stops it`
      : `publish ${name}: refused, it lacks ${lacks.length} that stop it`,
  );
  if (lacks.length === 0) return null;
  return {
    code: "environment_incomplete",
    environment: name,
    message: `${label} cannot start yet: it lacks ${lacksSummary(blocked)}. Nothing was pushed. Open ${FIRST_RUN_SETUP} and apply the plan: it creates what is missing.`,
    lacks,
    fix: { label: FIRST_RUN_SETUP, to: SETUP_PAGE_SLUG },
  };
}
