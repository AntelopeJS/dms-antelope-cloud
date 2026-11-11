import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MockState, Reply } from "./mock-cloud-api";
import {
  type AnsweringRoute,
  answered,
  type CloudProject,
  PROJECT_PATH,
  projectRepository,
  refusal,
  SLUG,
  withProject,
} from "./mock-cloud-environments";

/** The regions the mock offers new projects, the first being the default. */
export const MOCK_REGIONS = ["eu-central", "us-east"];

const NOT_GRANTED = "cloud.errors.projects.repository_not_granted";
const FIRST_SERVICE = "app";

function grantOf(state: MockState, repository: string): string | undefined {
  return state.grantedRepositories.find(
    (name) => name.toLowerCase() === repository.toLowerCase(),
  );
}

const repositoryLinkSchema = z.object({ repository: z.string().nullable() });

function linkRepository(
  state: MockState,
  project: CloudProject,
  body: string,
): Reply {
  const { repository } = repositoryLinkSchema.parse(JSON.parse(body));
  if (repository === null) {
    project.repository = null;
    return answered({ repository: null });
  }
  const grant = grantOf(state, repository);
  if (!grant) return refusal(403, NOT_GRANTED);
  project.repository = grant;
  return answered({ repository: grant });
}

const MIN_SLUG_LENGTH = 2;
const MAX_SLUG_LENGTH = 63;

const newProjectSchema = z.object({
  slug: z.string(),
  region: z.string().optional(),
  repository: z.string().optional(),
  branch: z.string().optional(),
});

function createProject(state: MockState, body: string): Reply {
  const request = newProjectSchema.parse(JSON.parse(body));
  const region = request.region ?? MOCK_REGIONS[0];
  const { length } = request.slug;
  if (
    !SLUG.test(request.slug) ||
    length < MIN_SLUG_LENGTH ||
    length > MAX_SLUG_LENGTH
  ) {
    return refusal(400, "cloud.errors.projects.invalid_slug");
  }
  if (!MOCK_REGIONS.includes(region)) {
    return refusal(400, "cloud.errors.projects.unknown_region");
  }
  const grant = request.repository && grantOf(state, request.repository);
  if (request.repository && !grant) return refusal(403, NOT_GRANTED);
  if (state.projects.some(({ slug }) => slug === request.slug)) {
    return refusal(409, "cloud.errors.projects.slug_taken");
  }
  const projectId = `prj-${request.slug}`;
  const environmentId = `env-${randomUUID().slice(0, 8)}`;
  const serviceId = `svc-${environmentId}-${FIRST_SERVICE}`;
  state.projects = [
    ...state.projects,
    {
      id: projectId,
      slug: request.slug,
      status: "active",
      region,
      repository: null,
      environments: [
        {
          id: environmentId,
          name: "production",
          branch: (grant && request.branch) || null,
          url: null,
          isProtected: true,
          services: grant
            ? [{ id: serviceId, name: FIRST_SERVICE, repository: grant }]
            : [],
        },
      ],
    },
  ];
  return answered({
    projectId,
    slug: request.slug,
    region,
    environmentId,
    serviceId: grant ? serviceId : null,
  });
}

export const PROJECT_ROUTES: AnsweringRoute[] = [
  {
    method: "GET",
    path: /^\/api\/cloud\/onboarding\/$/,
    answer: () =>
      answered({
        canCreateProjects: true,
        regions: MOCK_REGIONS,
        defaultRegion: MOCK_REGIONS[0],
      }),
  },
  {
    method: "POST",
    path: /^\/api\/cloud\/projects\/$/,
    answer: (state, request) => createProject(state, request.body),
  },
  {
    method: "GET",
    path: new RegExp(String.raw`${PROJECT_PATH}\/repository$`),
    answer: withProject((_state, project) =>
      answered({ repository: projectRepository(project) }),
    ),
  },
  {
    method: "PUT",
    path: new RegExp(String.raw`${PROJECT_PATH}\/repository$`),
    answer: withProject((state, project, { body }) =>
      linkRepository(state, project, body),
    ),
  },
];
