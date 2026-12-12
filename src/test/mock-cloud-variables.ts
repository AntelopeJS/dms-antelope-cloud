import type { EnvironmentVariable } from "@antelopejs/cloud-sdk";
import { z } from "zod";
import type { MockRequest, MockState, Reply } from "./mock-cloud-api";

const mockVariableSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("manual"),
    serviceId: z.string(),
    key: z.string(),
    secret: z.boolean(),
    value: z.string(),
  }),
  z.object({
    kind: z.literal("wired"),
    serviceId: z.string(),
    key: z.string(),
    publisher: z.string(),
    publishedKey: z.string(),
  }),
]);

/**
 * A variable a service of the mock holds: set by hand (`manual`), with its
 * value even when it is a secret, or following the value the `publisher`
 * service publishes under `publishedKey` (`wired`).
 */
export type MockVariable = z.infer<typeof mockVariableSchema>;

const publishedValueSchema = z.object({
  serviceId: z.string(),
  key: z.string(),
  secret: z.boolean(),
  value: z.string(),
});

const variablesStateSchema = z.object({
  variables: z.array(mockVariableSchema),
  published: z.array(publishedValueSchema),
  revealSecrets: z.boolean().default(false),
  refusedKey: z.string().nullable().default(null),
});

/**
 * The variables of the mock's services, the values services publish for
 * others to follow, whether the lists answer secret values too
 * (`revealSecrets`), as a cloud breaking its contract would, and the name of
 * a variable every write of is refused (`refusedKey`), `null` for none.
 */
export type VariablesState = z.infer<typeof variablesStateSchema>;

export function defaultVariables(): VariablesState {
  return {
    revealSecrets: false,
    refusedKey: null,
    published: [
      {
        serviceId: "svc-production-worker",
        key: "MONGO_URL",
        secret: true,
        value: "mongodb://mongo.example.test:27017/acme",
      },
    ],
    variables: [
      {
        kind: "wired",
        serviceId: "svc-production-web",
        key: "MONGODB_URL",
        publisher: "svc-production-worker",
        publishedKey: "MONGO_URL",
      },
      {
        serviceId: "svc-production-web",
        key: "STRIPE_PUBLISHABLE_KEY",
        kind: "manual",
        secret: false,
        value: "pk_test_mock_publishable",
      },
      {
        serviceId: "svc-production-web",
        key: "STRIPE_SECRET_KEY",
        kind: "manual",
        secret: true,
        value: "sk_test_mock_production",
      },
      {
        serviceId: "svc-production-worker",
        key: "MONGODB_URL",
        kind: "manual",
        secret: false,
        value: "mongodb://10.0.4.12:27017/acme",
      },
      {
        serviceId: "svc-preview-web",
        key: "STRIPE_SECRET_KEY",
        kind: "manual",
        secret: true,
        value: "sk_test_mock_preview",
      },
    ],
  };
}

const NOT_FOUND: Reply = { status: 404, body: { error: "not_found" } };
const NO_CONTENT: Reply = { status: 204 };

const writeSchema = z.object({
  value: z.string(),
  secret: z.boolean().optional(),
});

function listed(
  state: VariablesState,
  variable: MockVariable,
): EnvironmentVariable {
  const { serviceId, key } = variable;
  if (variable.kind === "manual") {
    const { secret, value } = variable;
    return {
      serviceId,
      key,
      secret,
      value: secret && !state.revealSecrets ? null : value,
      origin: { type: "manual" },
    };
  }
  const { publisher, publishedKey } = variable;
  const published = state.published.find(
    (candidate) =>
      candidate.serviceId === publisher && candidate.key === publishedKey,
  );
  const secret = published?.secret ?? false;
  return {
    serviceId,
    key,
    secret,
    value: published && !secret ? published.value : null,
    origin: { type: "resource", serviceId: publisher, publishedKey },
  };
}

function environmentServices(
  state: MockState,
  projectId: string,
  environmentId: string,
): string[] | undefined {
  return state.projects
    .find(({ id }) => id === projectId)
    ?.environments.find(({ id }) => id === environmentId)
    ?.services.map(({ id }) => id);
}

function indexOf(
  state: VariablesState,
  serviceId: string,
  key: string,
): number {
  return state.variables.findIndex(
    (variable) => variable.serviceId === serviceId && variable.key === key,
  );
}

function listReply(
  state: MockState,
  [projectId, environmentId]: string[],
): Reply {
  const services = environmentServices(state, projectId, environmentId);
  if (!services) return NOT_FOUND;
  const variables = state.variables.variables
    .filter(({ serviceId }) => services.includes(serviceId))
    .map((variable) => listed(state.variables, variable));
  return { status: 200, body: { variables } };
}

function putReply(
  state: MockState,
  request: MockRequest,
  [projectId, environmentId, serviceId, key]: string[],
): Reply {
  const services = environmentServices(state, projectId, environmentId);
  if (!services?.includes(serviceId)) return NOT_FOUND;
  const write = writeSchema.parse(JSON.parse(request.body));
  if (write.value === "") {
    return { status: 400, body: { error: "invalid_value" } };
  }
  if (state.variables.refusedKey === key) {
    return { status: 422, body: { error: "variable_refused" } };
  }
  const { variables } = state.variables;
  const index = indexOf(state.variables, serviceId, key);
  const held = index >= 0 ? variables[index] : undefined;
  if (held?.kind === "wired") {
    return { status: 409, body: { error: "variable_wired" } };
  }
  const next: MockVariable = {
    kind: "manual",
    serviceId,
    key,
    secret: held ? held.secret : (write.secret ?? true),
    value: write.value,
  };
  if (held) variables[index] = next;
  else variables.push(next);
  return { status: 200, body: listed(state.variables, next) };
}

function deleteReply(
  state: MockState,
  [projectId, environmentId, serviceId, key]: string[],
): Reply {
  const services = environmentServices(state, projectId, environmentId);
  const index = indexOf(state.variables, serviceId, key);
  if (!services?.includes(serviceId) || index < 0) return NOT_FOUND;
  state.variables.variables.splice(index, 1);
  return { status: 200 };
}

/**
 * Gives each copy the variables its source holds, as AntelopeJS Cloud's
 * environment copy does: a value or a secret as it is, and a variable that
 * follows a copied service following that service's copy.
 *
 * @param copies The id of each copy, by the id of its source
 */
export function copyVariables(
  state: VariablesState,
  copies: ReadonlyMap<string, string>,
): void {
  const copied = state.variables.flatMap((variable): MockVariable[] => {
    const serviceId = copies.get(variable.serviceId);
    if (serviceId === undefined) return [];
    if (variable.kind === "manual") return [{ ...variable, serviceId }];
    const publisher = copies.get(variable.publisher) ?? variable.publisher;
    return [{ ...variable, serviceId, publisher }];
  });
  state.variables.push(...copied);
}

interface VariableRoute {
  method: string;
  path: RegExp;
  answer: (
    state: MockState,
    request: MockRequest,
    path: string[],
  ) => Reply | null;
}

const ENVIRONMENT = "^/api/cloud/projects/([^/]+)/environments/([^/]+)";
const SERVICE_VARIABLE = new RegExp(
  `${ENVIRONMENT}/services/([^/]+)/variables/([^/]+)$`,
);

const ROUTES: VariableRoute[] = [
  {
    method: "GET",
    path: new RegExp(`${ENVIRONMENT}/variables$`),
    answer: (state, _request, path) => listReply(state, path),
  },
  {
    method: "PUT",
    path: SERVICE_VARIABLE,
    answer: putReply,
  },
  {
    method: "DELETE",
    path: SERVICE_VARIABLE,
    answer: (state, _request, path) => deleteReply(state, path),
  },
];

/**
 * The variables routes of the mock Cloud API, each behind `signedIn`, the
 * token check of the other project routes. Path segments arrive decoded.
 */
export function variableRoutes(
  signedIn: (
    state: MockState,
    request: MockRequest,
    answer: () => Reply,
  ) => Reply,
): VariableRoute[] {
  return ROUTES.map(({ method, path, answer }) => ({
    method,
    path,
    answer: (state, request, segments) =>
      signedIn(
        state,
        request,
        () =>
          answer(state, request, segments.map(decodeURIComponent)) ?? NOT_FOUND,
      ),
  }));
}

export const VARIABLE_CONTROL_ROUTES: [
  string,
  (state: MockState, body: string) => Reply,
][] = [
  [
    "GET /__mock/variables",
    (state) => ({ status: 200, body: state.variables }),
  ],
  [
    "POST /__mock/variables",
    (state, body) => {
      state.variables = variablesStateSchema.parse(JSON.parse(body));
      return NO_CONTENT;
    },
  ],
];
