import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MockRequest, MockState, Reply } from "./mock-cloud-api";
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

type NewProject = z.infer<typeof newProjectSchema>;

/**
 * Holds a project creation while a test holds them all. A keyed creation that
 * meets a held one for its slug answers `creation_in_progress` at once, as
 * AntelopeJS Cloud does while another create holds the slug.
 */
export async function holdCreation(
  state: MockState,
  { body, idempotencyKey }: MockRequest,
): Promise<Reply | undefined> {
  const held = state.heldCreations;
  if (!held) return undefined;
  const { slug } = newProjectSchema.parse(JSON.parse(body));
  if (idempotencyKey !== undefined && state.heldSlugs.includes(slug)) {
    return refusal(409, "cloud.errors.projects.creation_in_progress");
  }
  state.heldSlugs.push(slug);
  await held;
  return undefined;
}

/**
 * Holds each project creation the mock receives, unacted on, until the
 * function it returns releases them all.
 */
export function holdProjectCreations(state: MockState): () => void {
  let release = (): void => {};
  state.heldCreations = new Promise((resolve) => {
    release = resolve;
  });
  return () => {
    state.heldCreations = undefined;
    state.heldSlugs = [];
    release();
  };
}

function createProject(state: MockState, created: MockRequest): Reply {
  const request = newProjectSchema.parse(JSON.parse(created.body));
  if (created.idempotencyKey === undefined) return createNew(state, request);
  const scope = `${created.authorization} ${created.idempotencyKey}`;
  const fingerprint = JSON.stringify([
    request.slug,
    request.region ?? null,
    request.repository ?? null,
    request.branch ?? null,
  ]);
  const earlier = state.keyedCreations.get(scope);
  if (earlier && state.projects.some(({ id }) => id === earlier.projectId)) {
    return earlier.request === fingerprint
      ? answered(earlier.answer)
      : refusal(422, "cloud.errors.projects.idempotency_key_reused");
  }
  const reply = createNew(state, request);
  if (reply.status === 200 && reply.body) {
    state.keyedCreations.set(scope, {
      request: fingerprint,
      projectId: projectIdOf(request.slug),
      answer: reply.body,
    });
  }
  return reply;
}

function projectIdOf(slug: string): string {
  return `prj-${slug}`;
}

function createNew(state: MockState, request: NewProject): Reply {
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
  const projectId = projectIdOf(request.slug);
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
    answer: (state, request) => createProject(state, request),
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
