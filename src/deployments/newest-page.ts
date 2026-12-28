import {
  type CloudApi,
  CloudApiError,
  type EnvironmentDetail,
  type ProjectDeploymentPage,
} from "@antelopejs/cloud-sdk";

/** The most deployments the Cloud project route answers in one page. */
export const PAGE_SIZE = 100;
const HTTP_NOT_FOUND = 404;

/**
 * The newest deployments of the project, or of one of its environments, in
 * one page. Null while the Cloud project route answers 404.
 */
export async function readNewestPage(
  api: CloudApi,
  projectId: string,
  environmentId?: string,
): Promise<ProjectDeploymentPage | null> {
  try {
    return await api.projectDeployments.list(projectId, {
      environmentId,
      limit: PAGE_SIZE,
    });
  } catch (error) {
    if (error instanceof CloudApiError && error.status === HTTP_NOT_FOUND)
      return null;
    throw error;
  }
}

/** Whether an environment targets a deployment made after `page` was read. */
function isOutdated(
  { deployments }: ProjectDeploymentPage,
  environments: readonly EnvironmentDetail[],
): boolean {
  const newest = deployments[0]?.createdAt ?? "";
  return environments.some(
    ({ target }) =>
      target &&
      target.createdAt > newest &&
      !deployments.some(({ id }) => id === target.id),
  );
}

/** A project's environments, and what {@link readNewestPage} gives for it. */
export interface NewestRead {
  readonly environments: readonly EnvironmentDetail[];
  readonly page: ProjectDeploymentPage | null;
}

/**
 * Reads the project's environments and its newest page side by side. When
 * both fail, throws the environments' error. A page answered too early to
 * hold a deployment the environments target is read once more.
 */
export async function readEnvironmentsAndNewestPage(
  api: CloudApi,
  projectId: string,
): Promise<NewestRead> {
  const environmentsRead = api.environments.list(projectId);
  const pageRead = readNewestPage(api, projectId);
  pageRead.catch(() => undefined);
  const environments = await environmentsRead;
  const page = await pageRead;
  return page && isOutdated(page, environments)
    ? { environments, page: await readNewestPage(api, projectId) }
    : { environments, page };
}
