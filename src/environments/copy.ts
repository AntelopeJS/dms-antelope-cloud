import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";
import { conflict, type Refusal } from "../connection/refusals";
import { renewSecrets } from "../variables/decide";
import { readProjectConfig } from "../variables/project-config";

type NewEnvironmentBody = Parameters<CloudApi["environments"]["create"]>[1];

const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;
const COPY_UNFINISHED = "environment_copy_unfinished";

/**
 * How a page refuses a copy that may have left an environment holding the
 * secrets of the one it copies, by the code {@link createEnvironment} throws.
 */
export const COPY_REFUSALS: ReadonlyMap<string, Refusal> = new Map([
  [COPY_UNFINISHED, conflict(COPY_UNFINISHED)],
]);

function unfinished(): CloudApiError {
  return new CloudApiError(HTTP_CONFLICT, COPY_UNFINISHED);
}

/**
 * Asks AntelopeJS Cloud for the copy. A client error created nothing; any
 * other failure, such as a lost answer, may have created it.
 */
async function requestCopy(
  api: CloudApi,
  projectId: string,
  body: NewEnvironmentBody,
): Promise<string> {
  try {
    return (await api.environments.create(projectId, body)).environmentId;
  } catch (error) {
    if (error instanceof CloudApiError && error.status < HTTP_SERVER_ERROR) {
      throw error;
    }
    throw unfinished();
  }
}

/**
 * Creates an environment of the project. AntelopeJS Cloud copies the secrets
 * of `cloneFrom` with its services, so the copy then gets its own value of
 * each secret the project owns: see {@link renewSecrets}. A copy that cannot
 * get them all is deleted.
 *
 * @throws The `CloudApiError` of the call AntelopeJS Cloud refused, or the
 * code of {@link COPY_REFUSALS} when a copy may be left behind
 */
export async function createEnvironment(
  api: CloudApi,
  projectId: string,
  body: NewEnvironmentBody,
): Promise<void> {
  if (!body.cloneFrom) {
    await api.environments.create(projectId, body);
    return;
  }
  const config = await readProjectConfig();
  const environmentId = await requestCopy(api, projectId, body);
  try {
    await renewSecrets(api, { projectId, environmentId }, config);
  } catch (error) {
    await api.environments.delete(projectId, environmentId).catch(() => {
      throw unfinished();
    });
    throw error;
  }
}
