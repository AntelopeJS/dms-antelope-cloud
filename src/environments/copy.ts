import { type CloudApi, CloudApiError } from "@antelopejs/cloud-sdk";
import { conflict, type Refusal } from "../connection/refusals";
import { renewSecrets } from "../variables/decide";
import {
  type ProjectConfig,
  readProjectConfig,
} from "../variables/project-config";

type NewEnvironmentBody = Parameters<CloudApi["environments"]["create"]>[1];

const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;
const COPY_UNFINISHED = "environment_copy_unfinished";
const COPY_CONFIG_UNREADABLE = "environment_copy_config_unreadable";

/**
 * How a page refuses a copy, by the code {@link createEnvironment} throws: one
 * that may have left an environment holding the secrets of the one it copies,
 * or one it did not ask for because it cannot tell which secrets those are.
 */
export const COPY_REFUSALS: ReadonlyMap<string, Refusal> = new Map([
  [COPY_UNFINISHED, conflict(COPY_UNFINISHED)],
  [COPY_CONFIG_UNREADABLE, conflict(COPY_CONFIG_UNREADABLE)],
]);

function unfinished(): CloudApiError {
  return new CloudApiError(HTTP_CONFLICT, COPY_UNFINISHED);
}

/** The project's config, which tells its secrets apart: one that loads no module could not be read. */
async function readableConfig(): Promise<ProjectConfig> {
  const config = await readProjectConfig();
  if (Object.keys(config.modules).length === 0) {
    throw new CloudApiError(HTTP_CONFLICT, COPY_CONFIG_UNREADABLE);
  }
  return config;
}

/**
 * Gives an environment a copy left behind its own value of each secret the
 * project owns, as {@link createEnvironment} does for the copy it creates.
 *
 * @throws The `CloudApiError` of a write AntelopeJS Cloud refused, or a code
 * of {@link COPY_REFUSALS} when the project's config cannot be read
 */
export async function finishCopy(
  api: CloudApi,
  projectId: string,
  environmentId: string,
): Promise<void> {
  const config = await readableConfig();
  await renewSecrets(api, { projectId, environmentId }, config);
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
 * code of {@link COPY_REFUSALS} when a copy may be left behind, or when the
 * project's config cannot be read, before any copy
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
  const config = await readableConfig();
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
