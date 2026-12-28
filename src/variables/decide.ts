import { randomBytes } from "node:crypto";
import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";
import { HTTPResult } from "@antelopejs/interface-api";
import { announce } from "../connection/announce";
import { readConnection } from "../connection/current";
import {
  failedReadRefusal,
  type Outcome,
  type Refusal,
  send,
  write,
} from "./actions";
import { inTurn } from "../turns";
import { type DecidedPlan, type PlannedValue, secretGroupsOf } from "./decided";
import { type ProjectConfig, readProjectConfig } from "./project-config";
import { readVariables, type VariablesRead } from "./read";

const MESSAGE_KEY_PREFIX = "$dms_antelope_cloud.errors.";
const SECRET_BYTES = 32;
const HTTP_SERVER_ERROR = 500;

const NOT_CONNECTED: Refusal = { status: 409, error: "not_connected" };
const NO_PROJECT: Refusal = { status: 400, error: "project_required" };
const UNKNOWN_ENVIRONMENT: Refusal = {
  status: 422,
  error: "unknown_environment",
};
const NOTHING_TO_DECIDE: Refusal = { status: 409, error: "nothing_to_decide" };

/** How the action refuses when the project cannot be read. */
function unreadable(read: Exclude<VariablesRead, { kind: "ok" }>): Refusal {
  if (read.kind === "disconnected") return NOT_CONNECTED;
  if (read.kind === "no_project") return NO_PROJECT;
  return failedReadRefusal(read);
}

function refuse({ status, error }: Refusal): HTTPResult {
  return new HTTPResult(status, {
    error,
    message: `${MESSAGE_KEY_PREFIX}${error}`,
  });
}

/**
 * What setting the decided values answers: the variables it set, by
 * service, and the setup token when this run generated one. The token is in
 * this answer only: nothing else of the module holds or sends it again.
 */
export interface DecidedAnswer {
  readonly set: readonly { readonly service: string; readonly key: string }[];
  readonly setupToken?: string;
}

/** A secret nobody chose: 32 random bytes, in hex. */
function generated(): string {
  return randomBytes(SECRET_BYTES).toString("hex");
}

/** A variable as it is sent, and the group whose members share its value. */
interface Sent {
  readonly planned: PlannedValue;
  readonly value: string;
  readonly isSecret: boolean;
}

/**
 * The values of a plan as they are sent, in the plan's order: each text as
 * it is, one generated secret per group, and a generated setup token.
 */
function valuesOf({ sets }: DecidedPlan): Sent[] {
  const groups = new Map<string, string>();
  return sets.map((planned): Sent => {
    const { content } = planned;
    if (content.kind === "plain") {
      return { planned, value: content.value, isSecret: false };
    }
    if (content.kind === "setup_token") {
      return { planned, value: generated(), isSecret: true };
    }
    const value = groups.get(content.group) ?? generated();
    groups.set(content.group, value);
    return { planned, value, isSecret: true };
  });
}

function groupOf({ planned }: Sent): string | null {
  return planned.content.kind === "secret" ? planned.content.group : null;
}

/**
 * The order the values are sent in: those one service holds alone, then a
 * secret several services share, one after the other, then the setup token.
 * A shared secret is so half-written for the time of one request at most.
 */
function inSendOrder(values: readonly Sent[]): Sent[] {
  const members = new Map<string, number>();
  const firsts = new Map<string, number>();
  values.forEach((sent, index) => {
    const group = groupOf(sent);
    if (group === null) return;
    members.set(group, (members.get(group) ?? 0) + 1);
    if (!firsts.has(group)) firsts.set(group, index);
  });
  const rank = (sent: Sent): number => {
    if (sent.planned.content.kind === "setup_token") return 2;
    return (members.get(groupOf(sent) ?? "") ?? 0) > 1 ? 1 : 0;
  };
  const together = (sent: Sent): number =>
    rank(sent) === 1 ? (firsts.get(groupOf(sent) ?? "") ?? 0) : 0;
  return [...values].sort(
    (left, right) =>
      rank(left) - rank(right) || together(left) - together(right),
  );
}

/** Asks AntelopeJS Cloud to remove a value, and says whether it answered: a refusal is an answer. */
async function isRemovalAnswered(
  api: CloudApi,
  at: { readonly projectId: string; readonly environmentId: string },
  { planned: { serviceId, key } }: Sent,
): Promise<boolean> {
  try {
    await api.deleteVariable(at.projectId, at.environmentId, serviceId, key);
    return true;
  } catch (error) {
    return error instanceof CloudApiError && error.status < HTTP_SERVER_ERROR;
  }
}

/**
 * Takes back the members of a shared secret this run wrote, once another
 * member of it was refused: a half-written group would leave two services
 * with values nobody can match. Every member is asked for, and one whose
 * removal got no usable answer is asked for once more. A removal AntelopeJS
 * Cloud refuses, or does not answer twice, is left for the person, who sees
 * both rows.
 */
async function takeBack(
  api: CloudApi,
  at: { readonly projectId: string; readonly environmentId: string },
  written: readonly Sent[],
  refused: Sent,
): Promise<void> {
  const group = groupOf(refused);
  if (group === null) return;
  for (const one of written.filter((sent) => groupOf(sent) === group)) {
    const isAnswered = await isRemovalAnswered(api, at, one);
    if (!isAnswered) await isRemovalAnswered(api, at, one);
  }
}

/** What writing the values of a plan did: those written, and how it ended. */
export interface DecidedWrites {
  readonly written: readonly Sent[];
  readonly outcome: Outcome;
}

/**
 * Writes the values of a plan on an environment, one after the other. When
 * one is refused, the members of its shared secret already written are taken
 * back, and the writes stop there. One that got no usable answer may have
 * been written, so it is taken back too.
 *
 * @param sendOne How a write is sent: {@link send} turns a refusal into the
 * outcome, a sender that does not catch lets the `CloudApiError` through
 * @throws What `sendOne` throws, once the shared secret is taken back
 */
export async function writeDecided(
  api: CloudApi,
  at: { readonly projectId: string; readonly environmentId: string },
  plan: DecidedPlan,
  sendOne: (write: () => Promise<void>) => Promise<Outcome>,
): Promise<DecidedWrites> {
  const written: Sent[] = [];
  for (const sent of inSendOrder(valuesOf(plan))) {
    const { serviceId, key } = sent.planned;
    let outcome: Outcome;
    try {
      outcome = await sendOne(async () => {
        await api.setVariable(at.projectId, at.environmentId, serviceId, key, {
          value: sent.value,
          secret: sent.isSecret,
        });
      });
    } catch (error) {
      const isRefused =
        error instanceof CloudApiError && error.status < HTTP_SERVER_ERROR;
      const landed = isRefused ? written : [...written, sent];
      await takeBack(api, at, landed, sent);
      throw error;
    }
    if (outcome !== "written") {
      await takeBack(api, at, written, sent);
      return { written, outcome };
    }
    written.push(sent);
  }
  return { written, outcome: "written" };
}

/**
 * One generated value per set of secrets that a variable ties together: a
 * variable that carries two secrets makes their holders share one value.
 *
 * @param held The secrets each variable carries
 */
function valuePerSecret(
  held: readonly (readonly string[])[],
): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const secrets of held) {
    const value = generated();
    const tied = new Set(secrets.map((secret) => values.get(secret)));
    for (const [secret, earlier] of values) {
      if (tied.has(earlier)) values.set(secret, value);
    }
    for (const secret of secrets) values.set(secret, value);
  }
  return values;
}

/**
 * Replaces each secret the project owns that an environment holds, the setup
 * token included, with a generated one. Services that hold the same secret
 * get the same new value. A variable that carries such a secret is replaced
 * whatever else it feeds. One that follows a resource, an address and a
 * credential of another service stay as they are.
 *
 * @throws What the SDK throws for a call AntelopeJS Cloud does not accept
 */
export async function renewSecrets(
  api: CloudApi,
  at: { readonly projectId: string; readonly environmentId: string },
  config: ProjectConfig,
): Promise<void> {
  const { projectId, environmentId } = at;
  const { variables } = await api.listVariables(projectId, environmentId);
  const owned = variables.flatMap(({ serviceId, key, origin }) => {
    const secrets = origin.type === "manual" ? secretGroupsOf(config, key) : [];
    return secrets.length > 0 ? [{ serviceId, key, secrets }] : [];
  });
  const values = valuePerSecret(owned.map(({ secrets }) => secrets));
  for (const { serviceId, key, secrets } of owned) {
    const value = values.get(secrets[0]);
    if (value === undefined) continue;
    await api.setVariable(projectId, environmentId, serviceId, key, {
      value,
      secret: true,
    });
  }
}

/**
 * Runs `run`, which reads what a project's environments lack and then writes
 * it, once every such run on the project has ended: two that read together
 * would each generate their own secrets, and the later write would replace
 * the value the earlier run gave out.
 */
export function inVariablesTurn<T>(
  projectId: string | null,
  run: () => Promise<T>,
): Promise<T> {
  return inTurn(`variables ${projectId}`, run);
}

/**
 * Sets the values AntelopeJS Cloud can decide on an environment of the
 * project the tenant publishes: the addresses of its app and its dashboard,
 * the header AntelopeJS Cloud's gateway sets, and the secrets the project
 * owns, generated here and sent as secrets. The plan is computed from a new
 * read, so a variable a service holds by then is left as it is. The project's
 * config is loaded before that read lists the variables, so the list is not
 * left waiting for the config: a variable another person or server sets in
 * the meantime is not replaced. A generated secret is never logged nor
 * stored, and none is answered but the setup token, once. When a write is
 * refused, the tenant's open pages read again, to show the values set before
 * it.
 *
 * @param environment The environment, by id or by name
 * @throws The refusal of a tenant without a project, of an environment the
 * project lacks, of one with nothing left to decide, or of a write
 * AntelopeJS Cloud refuses
 */
export async function setDecided(
  tenantId: string,
  environment: string,
): Promise<DecidedAnswer> {
  const stored = await readConnection(tenantId);
  const projectId = stored?.state === "connected" ? stored.projectId : null;
  return inVariablesTurn(projectId, () => setMissing(tenantId, environment));
}

async function setMissing(
  tenantId: string,
  environment: string,
): Promise<DecidedAnswer> {
  await readProjectConfig();
  const read = await readVariables(await readConnection(tenantId));
  if (read.kind !== "ok") throw refuse(unreadable(read));
  const decided = read.decided.find(
    ({ environmentId, environmentName }) =>
      environmentId === environment || environmentName === environment,
  );
  if (!decided) throw refuse(UNKNOWN_ENVIRONMENT);
  if (decided.plan.sets.length === 0) throw refuse(NOTHING_TO_DECIDE);
  const { environmentId } = decided;
  const written: Sent[] = [];
  await write(tenantId, async (api, projectId): Promise<Outcome> => {
    const writes = await writeDecided(
      api,
      { projectId, environmentId },
      decided.plan,
      send,
    );
    written.push(...writes.written);
    return writes.outcome;
  }).catch(async (error: unknown) => {
    await announce(tenantId);
    throw error;
  });
  const token = written.find(
    ({ planned }) => planned.content.kind === "setup_token",
  );
  const set = written.map(({ planned }) => ({
    service: planned.serviceName,
    key: planned.key,
  }));
  return token ? { set, setupToken: token.value } : { set };
}
