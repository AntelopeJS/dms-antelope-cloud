# Backend test harness and mock cloud API

No test calls a real AntelopeJS Cloud. The backend tests and the e2e run talk to a mock API, [`mock-cloud.ts`](./mock-cloud.ts), which records the method and path of every request it receives. The backend tests drive it in process. The e2e run starts it as its own process, [`mock-cloud-cli.ts`](./mock-cloud-cli.ts), and drives it over HTTP.

## Cloud API routes

Unknown routes answer 404 with `{ "error": "not_found" }`. Every route below `/api/cloud/projects/` and the onboarding route answer 401 to a token the mock did not issue.

| Route | What it does |
| --- | --- |
| `GET /api/cloud/health` | Answers the health answer the tests set, `{ "status": "ok", "revision": "mock-revision" }` at start |
| `POST /api/cloud/cli/device` | Issues a new device code with the user code `MOCK-CODE`, a 1 s polling interval and a 15 min expiry |
| `POST /api/cloud/cli/token` | Answers 400 `authorization_pending` until the device code is decided, then a token for the workspace `Acme` once, `access_denied` or `expired_token`. A code traded already, or unknown, answers 400 `invalid_grant` |
| `GET /api/cloud/projects/` | Lists the workspace's projects, `acme-shop` at start, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}` | Answers one project with the environments and services the environment routes answer, a service `running` once it runs a revision and `pending` before, or 404, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/resources` | Answers the databases the environment runs, `[]` at start. 404 for an unknown project or environment, 401 for a token it did not issue |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan` | Takes `{ "modules": [...] }` and answers the plan: what it would create, what already runs, what it cannot provide, the cost, the limits and the refusals of the workspace's tier. It knows the modules of its catalog (see `src/test/mock-cloud-resources.ts`) and ignores the others |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan/apply` | Creates what the plan lists, adds each database to the environment as a service no deployment ships a revision to, and answers `{ created, plan }`. Answers 409 with the error key of the plan's first refusal, such as `cloud.errors.resources.over_service_limit`, before any write, and 503 with `Retry-After` while it is set busy |
| `GET /api/cloud/projects/{id}/environments/{env}/variables` | Lists the variables of the environment's services. A secret's value is null, and so is the value of a variable that follows a published secret |
| `PUT /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Sets `{ value, secret? }`: 400 `invalid_value` for an empty value, 409 `variable_wired` for a variable that follows a resource, 422 `variable_refused` for the name the control route refuses. A new key is a secret unless `secret` is `false`; a held key keeps its kind |
| `DELETE /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Removes the variable, or answers 404 |
| `GET /api/cloud/projects/{id}/deployments` | Lists the project's deployments, newest first, filtered by `environmentId` and `status`. Answers 404 after `setProjectRoute(false)`, as the Cloud does until it ships the route |
| `GET /api/cloud/projects/{id}/environments` | Lists the project's environments. Each serves the last of its deployments that went live and targets its latest one. Its state is `sleep` while a service sleeps, `build` while its latest deployment rolls out, `waiting` before its first deployment, `live` while it serves one, and `failed` otherwise. `acme-shop` has `preview` and a protected `production` at start, each building `env/<name>` from `acme/acme-shop` |
| `GET /api/cloud/projects/{id}/environments/{environmentId}` | Answers one environment as the list does, or 404 |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/health` | Answers each service's runtime as `running`, or `sleeping` after `setSleeping` |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/services` | Creates a service from an upload or a repository, with its port and its exposure, and answers `{ serviceId, name, appName }`. Answers 409 for a name the environment has or an app name any project has, 403 `cloud.errors.projects.repository_not_granted` for a repository the GitHub installation does not grant, and 400 for a port outside 1024 to 65535 or a public service with no port |
| `GET /api/cloud/services/{id}/settings` | Answers what builds the service, its scaling, its volume and the volume sizes allowed |
| `PUT /api/cloud/services/{id}/port` | Sets `{ port }`, or removes it with `null`. Answers 400 `cloud.errors.settings.invalid_port` outside 1024 to 65535, and 409 `cloud.errors.settings.public_needs_port` for removing the port of a public service |
| `PUT /api/cloud/services/{id}/network` | Opens the service to the internet, or closes it: `{ isPublic }`. Answers 409 `cloud.errors.settings.public_needs_port` for a service with no port |
| `POST /api/cloud/services/{id}/variables/references` | Makes the variable `key` follow what another service of the environment publishes: `{ key, serviceId, publishedKey }`. Answers 409 `cloud.errors.settings.duplicate_key` for a key the service holds, and 404 for a service or a key nothing publishes |
| `POST /api/cloud/services/{id}/volumes` | Attaches a volume, `{ name, mountPath, sizeGb }`. Answers 409 `cloud.errors.settings.volume_already_attached` for a service that has one |
| `GET /api/cloud/services/{id}/deployments` | Answers the service's active builds and revisions, each with its build's branch and commit |
| `POST /api/cloud/services/{id}/deployments/{revisionId}/rollback` | Moves the service back to the revision. Once every service of the environment runs one earlier deployment's revisions, it records a `rollback` deployment that serves them. Answers 409 for a revision it cannot go back to |
| `GET /api/cloud/services/{id}/logs` | Streams the service's lines as server-sent events from the line after `Last-Event-ID`, then each new one. Answers `not_deployed` for a service that runs no revision |
| `GET /api/cloud/deployments/{id}` | Answers one deployment, its builds and why it failed |
| `GET /api/cloud/deployments/{id}/progress` | Streams the deployment's status as server-sent events until it ends |
| `GET /api/cloud/builds/{id}/logs` | Streams the end of a build's log as server-sent events: the line naming the recipe, the newest `limit` lines oldest first, then `end`. A build is `build-<deployment id>`. Answers 404 for a build no deployment has and after `deployments.buildLogs.forget(id)`, and an `error` event during a log outage |
| `GET /api/cloud/onboarding/` | Answers that the workspace can create projects in `eu-central` or `us-east`, `eu-central` by default |
| `POST /api/cloud/projects/` | Creates a project `prj-<slug>` with a protected `production` environment. With a `repository` and a `branch`, Production builds that branch and has one service, `app`, building from the repository; without them it builds no branch and has no service. Answers 400 `cloud.errors.projects.invalid_slug` for a slug shorter than 2 characters or not a DNS label, 403 `cloud.errors.projects.repository_not_granted` for a repository the GitHub installation does not grant, and 409 `cloud.errors.projects.slug_taken` for a slug the workspace has |
| `GET /api/cloud/projects/{id}/repository` | Answers the repository the project links, else the one most of its services build from: `acme/acme-shop` for `acme-shop` at start |
| `PUT /api/cloud/projects/{id}/repository` | Links a repository the GitHub installation grants, `acme/acme-shop` at start. Answers 403 `cloud.errors.projects.repository_not_granted` for any other |
| `POST /api/cloud/projects/{id}/environments` | Creates an environment with the services of `cloneFrom`, as AntelopeJS Cloud copies them: each copy holds its source's variables and secrets, a variable that follows a copied service follows its copy, and a database it copies is never delivered (`undeliveredDatabases()`). Answers 400 `cloud.errors.project.invalid_branch` for a branch git rejects, then 409 `cloud.errors.limits.environments_per_project` past the plan's allowance, which has no limit at start, before it checks the name is free |
| `POST /api/cloud/projects/{id}/environments/{envId}/promotion` | Records a deployment of the commit sent, or of a branch tip, that ships a revision to each service building from the project's repository, and serves it unless the build was told to fail. Answers 409 `cloud.errors.promotion.no_repository` when the project builds from no repository, and 409 `cloud.errors.promotion.no_target_services` when no service of the environment builds from it |
| `POST /api/cloud/projects/{id}/environments/{envId}/deletion` | Deletes the environment. Answers 409 `cloud.errors.project.environment_protected` for a protected one |

## Starting state

At start, on `production`, the `web` service follows the `MONGO_URL` secret the `worker` service publishes as `MONGODB_URL`, and holds a plain `STRIPE_PUBLISHABLE_KEY` and a secret `STRIPE_SECRET_KEY`. `worker` holds a plain `MONGODB_URL` of its own. On `preview`, `web` holds a secret `STRIPE_SECRET_KEY`. The variables routes answer 401 to a token the mock did not issue, and 404 for a project, environment or service it does not have.

The mock holds each project's environments in one place, and every route that answers an environment reads them there. What an environment serves and targets follows from its deployments. At start those come from one story, [`mock-cloud-story.ts`](./mock-cloud-story.ts):

- On preview, #3 failed its build, #4 serves and #5 builds.
- On production, #2 served before #3, which serves, and #4 failed its health check.

The log answers come from the same story. As on AntelopeJS Cloud, deployment numbers count up within each environment. A promotion, a push or a rollback takes the number after the environment's last deployment.

## The managed token

The mock also accepts `mock-managed-token` from the start, as the token of an AntelopeJS Cloud development environment. It reaches the project `prj-acme-shop` and what sits below it, and the services, deployments and builds, which are addressed by id. It answers 403 `cloud.errors.access.forbidden` on the list and creation of projects, on the onboarding route and on any other project. `POST /__mock/revoke` refuses it with 401 like every other token.

The backend tests that run the module in a development environment call `withManagedConnection()` ([`helpers/managed.ts`](./helpers/managed.ts)). It starts the module's options parser again with `managed` for the suite. The `managed-development-environment` journey starts the playground's backend with `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID`.

## Control routes

The e2e run drives the mock over HTTP with these routes:

| Route | What it does |
| --- | --- |
| `GET /__mock/requests` | Answers `{ "requests": ["GET /api/cloud/health"] }`, the requests received so far |
| `POST /__mock/health` | Sets the health answer to `{ "kind": "ok", "revision": "abc123" }`, to `{ "kind": "error", "status": 503 }`, to `{ "kind": "body", "body": "…" }`, a 200 with that text, or to `{ "kind": "silent" }`, no answer at all |
| `POST /__mock/device` | Decides the last device code: `{ "decision": "approve" }`, `"deny"` or `"expire"` |
| `POST /__mock/projects` | Sets the workspace's projects, each as `GET /api/cloud/projects/{id}` answers it: `{ "projects": [...] }`. Their environments build `env/<name>`, `production` is protected, and their services build from `acme/acme-shop` |
| `POST /__mock/slow-down` | Answers the next token trades with 429 `slow_down`: `{ "times": 1 }` for one |
| `POST /__mock/revoke` | Answers 401 to every token issued so far, the managed token included |
| `POST /__mock/managed-project` | Limits the managed token to another project: `{ "projectId": "prj-other" }` makes it answer 403 on `prj-acme-shop` |
| `POST /__mock/resources` | Sets the databases an environment runs: `{ "environmentId": "env-production", "resources": [...] }` |
| `POST /__mock/tier` | Sets the tier of the workspace's plan, `"pro"` at start: `{ "tier": "free" }` makes a preview environment, a third service and a second database refuse as the Free plan does |
| `POST /__mock/catalog` | Replaces the catalog of modules that need a database: `{ "entries": [...] }`. At start it holds `@antelopejs/mongodb`, `@antelopejs/redis` (from the Hobby tier), `@antelopejs/mysql` (from Pro) and `@antelopejs/postgres`, which it does not offer |
| `GET /__mock/volumes` | Answers the volume each service mounts: `{ "volumes": [{ "serviceId": "…", "name": "…", "mountPath": "…", "sizeGb": 1 }] }` |
| `POST /__mock/volumes/refuse` | Refuses every volume a service asks for with a 409 and this error code, as AntelopeJS Cloud does past a ceiling of the workspace's plan: `{ "code": "cloud.errors.limits.volumes_per_workspace" }`; `{ "code": null }` accepts them again |
| `POST /__mock/apply-busy` | Makes the apply answer 503, as when another apply holds the lock: `{ "busy": true }` |
| `GET /__mock/variables` | Answers `{ variables, published, revealSecrets, refusedKey }`, secret values included |
| `POST /__mock/variables` | Replaces the variables state. `revealSecrets: true` makes the variables list answer secret values, as a cloud breaking its contract would. `refusedKey` names a variable every write of is refused, `null` for none |
| `POST /__mock/deployments/advance` | Moves a deployment to a status: `{ "deploymentId": "dep-preview-5", "status": "succeeded" }` |
| `POST /__mock/deployments/commit` | Starts a queued deployment of a pushed commit and answers `{ "deploymentId" }`: `{ "environmentId": "env-preview", "commit": "<sha>" }`. With `"buildFailure": "<summary>"` its build fails with that summary once it is advanced to `failed`; without it, it fails at the health check, or with `"failureKey": "<key>"`, such as `cloud.errors.builds.missing_port`, which the Cloud ends a deployment with after a build that succeeded. `advance` moves it on |
| `POST /__mock/deployments/log` | Appends a line to a service's logs: `{ "serviceId": "svc-production-web", "level": "error", "message": "…" }` |
| `POST /__mock/deployments/end-logs` | Ends a service's log streams for good: `{ "serviceId": "…" }` |
| `POST /__mock/deployments/drop` | Ends every open stream as a network drop would; `{ "outage": true }` also answers 503 to log reads until `restore` |
| `POST /__mock/deployments/restore` | Answers log reads again after an outage |
| `POST /__mock/deployments/sleep` | Scales a service to zero or wakes it: `{ "serviceId": "…", "sleeping": true }` |
| `POST /__mock/deployments/busy` | Answers the next log reads with 429 and `Retry-After: 8`: `{ "times": 1 }` |
| `POST /__mock/deployments/fail-rollbacks` | Answers a service's next rollbacks with 500: `{ "serviceId": "…", "times": 1 }` |
| `POST /__mock/deployments/project-route` | Serves the project deployments route, or answers it with 404: `{ "available": false }` |
| `POST /__mock/environments` | Sets a project's environments and replaces their deployments: `{ "projectId": "prj-acme-shop", "environments": [{ "id": "env-production", "name": "production", "serving": { "number": 2, "commit": "<sha>" }, "services": ["web"] }] }`. Each serves `serving` and targets `target`, `serving` unless it names another, such as `{ "number": 3, "commit": "<sha>", "status": "building" }`. Their services build from `acme/acme-shop` unless an environment names another `repository`, or `null` for none. A service is its name, or an object that also names its `dockerfilePath`, its `volume`, its `port`, whether it `isPublic`, and whether it is a `managed` database |
| `POST /__mock/plan` | Sets how many environments a project may hold: `{ "environmentsPerProject": 1 }` as on Free, `null` for no limit |
| `POST /__mock/github` | Sets the repositories the GitHub installation grants: `{ "repositories": ["acme/acme-shop"] }` |
| `POST /__mock/fail-next-build` | Fails the build of the next promotion or push: its deployment fails and the environment keeps serving what it served |
| `POST /__mock/push` | Takes `{ branch, commit }` and stands in for GitHub's push webhook: deploys the commit on every environment that tracks the branch |
| `POST /__mock/reset` | Forgets the requests, codes and tokens, and restores the default health answer, projects, resources, tier, catalog, variables, deployments, environments, plan, GitHub grants and answers |

## In-process controls

The backend tests can hold answers back with `setLatency({ device, token })`. The device route's answer, and the answer that hands out a token, then arrive that many milliseconds after the mock decided them.

- `setNextDeviceInterval(seconds)` sets the polling interval of the next device code alone. The `signIn` helper uses it, so a test that only needs a signed-in workspace does not wait the 1 s of the other codes.
- `setEnvironments`, `setEnvironmentAllowance`, `grantRepositories` and `failNextBuild` do what the control routes do.
- `holdAnswers(when)` holds back the answers to the Cloud API requests that `when` accepts, given their `"METHOD /path"`, once the mock decided them. The function it returns releases them all.
- `loseAnswers(count)` makes the next `count` Cloud API requests answer 502 once the mock acted on them.
- `environmentsOf`, `linkedRepository` and `servicesOf` read what the mock holds. Each environment the mock holds at start builds `env/<name>` and answers on `https://<name>.acme-shop.example.test`.
- The `variables` property holds the variables the mock holds, secret values included.
- `deployments` holds the same controls as `/__mock/deployments/*` (`deployCommit` for `commit`). It adds `set(deployments)`, which replaces every deployment, and `setLaterPages(mode)`, which makes the project route refuse, repeat, empty or ignore the cursor of the pages after the first. It records `rollbacks`, `logReads` and the `openStreams`.

## Project config

The backend tests of the Resources page need modules to plan for. `ajs module test` takes the module's folder as the project folder, and reads the project's modules from the `antelope.config.ts` it finds there. So those suites write one before each test and remove it after ([`helpers/project.ts`](./helpers/project.ts)). The file is ignored by git. The e2e run reads the playground's own `antelope.config.ts`.

## Repositories

The backend tests publish to a working repository with a bare repository as its origin, both rebuilt for each test.

The e2e journeys also build their repositories with a bare repository as origin. A journey that needs a GitHub remote names origin `https://github.com/acme/acme-shop.git`, and maps that URL to the bare repository with `url.<bare>.insteadOf`. The pages then read a GitHub remote while every push stays on the machine. The mock cannot see a push, so a journey delivers one with `POST /__mock/push`.
