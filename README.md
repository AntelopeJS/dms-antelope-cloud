# Antelope Cloud for the AntelopeJS DMS

`@antelopejs/dms-antelope-cloud` is the DMS module that connects a DMS project to Antelope Cloud and publishes it. It adds an **Antelope Cloud** entry to the DMS sidebar, under `/modules/antelope-cloud`.

The sidebar has every page of the Publishing design, grouped as Release, Environments, Antelope Cloud, Onboarding and Shell. These pages work:

- **Unpublished changes, Versions and each version's page.** They publish the project's git repository and list its versions, as [Publishing](#publishing) describes.
- **Connection.** The owner signs the DMS workspace in to Antelope Cloud with a device code, chooses the cloud project it publishes, sees the GitHub repository it builds from, and disconnects the project or signs out. The page also shows the Antelope Cloud API the module talks to and whether that API answers its health check.
- **Variables.** The owner lists and edits the variables of each environment, as described below.
- **Resources.** The owner sees what Antelope Cloud runs for each environment of the chosen project, derived from the modules in the running project's `antelope.config.ts`: the databases that run, the ones the plan creates, and the needs Cloud cannot provide, each with the figures the Cloud API gives. A banner tells how many dependencies are not running yet, and **Review plan** opens the plan as Cloud computes it, with its cost, its limits and every refusal. The plan can be applied only when Cloud accepts it, and the backend applies it with the stored token. The page also answers, for an environment name, what the next version would add there, as a banner the publish form can show.
- **Deployments.** Every deployment Antelope Cloud ran for the project, newest first: its environment, status, trigger, start and duration, with In progress, Failed and Rollbacks tabs. A deployment that still runs updates on screen without a reload. Opening one shows its route from Queued to Live, where a failed one stopped and what its environment still serves, and offers to roll the environment back to it.
- **Logs.** What a service of an environment prints, streamed live, with a search and a level filter. The page says when the environment sleeps, and when the stream dropped and is resuming; it replays the lines it missed.

Every other page shows an empty state that says what it will hold.

The Variables page lists the variables of every environment of the chosen project, grouped by environment: those Antelope Cloud wires from a resource, those the owner set, and the `envOverrides` keys of `antelope.config.ts` that no service of the environment holds. A value the owner set on a service while a resource wires the same key on another service reads as overridden. The owner adds a variable to a service, sets a row's value, and removes a variable. Secret values are write-only: the browser sends a new value, and no answer, dialog or refusal carries one back. The page also names the secrets `antelope.config.ts` sets for every environment at once, a module config value named like a secret, written in the file, with no `envOverrides` entry, and the `envOverrides` lines that hand them to Antelope Cloud. It loads the running project's config with `ConfigLoader` from `@antelopejs/core`, a peer dependency, in a child process that sees no environment variable and no `.env` file, so a value the file reads from the environment is never named. A config file that throws when an environment variable is missing does not load there, and the page then names no hardcoded secret. It loads the config again after 30 seconds.

The sign-in runs on the DMS backend: the browser only shows the code to confirm and the link to confirm it at. The backend keeps one Antelope Cloud token per DMS workspace, encrypted with the `secretKey` option in the module's MongoDB collection, and never sends it to the browser.

Every call to Antelope Cloud runs on the DMS backend with that token, the log stream included: the browser reads the Logs page's own stream route, which relays the Cloud's. The Deployments list reads the Cloud's project deployments route; while the Cloud answers it with 404, the list is composed from each environment's serving and target deployments and its services' histories, and a deployment only those histories name shows `—` for its number.

Module pages are for the platform owner only, like every DMS module page.

## Layout

```text
src/
├── index.ts                 # lifecycle: parses the options, registers pages and the frontend
├── config.ts                # the apiUrl, secretKey and repositoryPath options
├── cloud-status.ts          # the health probe and the rows the Connection page shows
├── connection/              # the stored sign-in, its encryption, the device-flow poller, the page's content
├── deployments/             # the deployment lifecycle table, the Cloud reads, the follower, rollback, the blocks' content
├── variables/               # the Variables rows, the project config read, the page's content, dialogs and writes
├── git/                     # the repository: changes, versions, environments and the publish
├── logs/relay.ts            # the Logs page's stream: one Cloud log stream relayed as server-sent events
├── pages/navigation.ts      # the sidebar table: groups, pages, stub texts
├── pages/connection.ts      # the Connection page and its routes
├── pages/changes.ts         # Unpublished changes and its summary and publish routes
├── pages/versions.ts        # Versions and its list route
├── pages/version.ts         # one version, hidden under Versions at version/:number
├── pages/resources.ts       # the Resources page and its routes
├── resources/               # the project's modules, the one read of an environment, the plan, the apply, the page's content
├── pages/variables.ts       # the Variables page and its routes
├── pages/deployments.ts     # the Deployments page, its list and the publish-steps route
├── pages/deployment.ts      # one deployment's page and its rollback route
├── pages/logs.ts            # the Logs page and its stream route
└── test/                    # backend tests, the mock cloud API, the test harness
frontend-vue/                # the module's Vue frontend package: the Publishing components, the navbar chip, the log viewer, the English texts
playground/                  # the development project that runs the module
e2e/                         # Playwright tests and their configuration
scripts/check-leaks.mts      # the leak check
```

## Configure the module

The module reads three options from the project's `antelope.config.ts`. [Publishing](#publishing) describes what `repositoryPath` is used for.

| Option | Default | What it does |
| --- | --- | --- |
| `apiUrl` | `https://api.antelopejs.cloud` | Base URL of the Antelope Cloud API. The Connection page asks `GET <apiUrl>/api/cloud/health`, and the sign-in and project reads go there too. |
| `secretKey` | none, required | The secret the stored Antelope Cloud tokens are encrypted with, at least 32 characters. The module derives an AES-256-GCM key from it with HKDF-SHA256. Changing it makes the stored tokens unreadable: each workspace then signs in again. |
| `repositoryPath` | the folder the process runs in | Root of the project's git work tree, which Publishing commits, tags and pushes. A relative path resolves against the folder the process runs in. |

`apiUrl` must be an absolute `http` or `https` URL, and `secretKey` a string of at least 32 characters. The module refuses to start otherwise, and the error names the option.

```typescript fragment
modules: {
  "antelope-cloud": {
    source: { type: "local", path: "../dms-antelope-cloud" },
    config: {
      apiUrl: "https://api.antelopejs.cloud",
      secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY,
    },
  },
}
```

The playground sets `apiUrl` from the `ANTELOPE_CLOUD_API_URL` environment variable. When the variable is unset or empty, the playground talks to the production API. It sets `secretKey` from `ANTELOPE_CLOUD_SECRET_KEY`, and falls back to a development-only key when the variable is unset or empty.

## Run the playground

Use the Node.js version that `.nvmrc` names, pnpm and Docker Compose, which supplies MongoDB and a local mail inbox.

```bash
pnpm install
pnpm services:up
pnpm dev
```

In a second terminal, once the backend prints its API address, start the dashboard:

```bash
pnpm frontend:dev
```

Open the URL the dashboard prints, complete onboarding to create the owner, then open **Modules → Antelope Cloud**. The backend listens on port 5010 and the dashboard on port 3001.

To run the playground against the mock cloud API instead of the production API, build it with `pnpm build:test`, start it with `node dist-test/test/mock-cloud-cli.js --port 4010`, and start the backend with `ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev`.

## Test it

| Command | What it runs |
| --- | --- |
| `pnpm run checks` | Typecheck, lint, format, knip, `pnpm test`, size, suppression and sync checks |
| `pnpm test` | The Vitest suite of `frontend-vue/` |
| `pnpm test:backend` | Builds the module and `src/test/`, then `ajs module test` boots the module with the playground's providers on an in-memory MongoDB |
| `pnpm e2e` | Builds, then Playwright starts the mock cloud API, an in-memory MongoDB, the playground backend and the dashboard, and drives the dashboard in Chromium |
| `pnpm leaks` | The leak check |
| `pnpm leaks:test` | The `node:test` suite of the leak check |
| `pnpm build` | Compiles the published module to `dist/`, without the tests |
| `pnpm frontend:verify` | Builds and type-checks the frontend against the installed DMS |

Before the first `pnpm e2e`, install Chromium with `pnpm exec playwright install chromium`. The e2e run uses ports 4010, 27118, 5010 and 3001, so stop `pnpm dev` and `pnpm frontend:dev` before you run it. To keep screenshots of each state the test reaches, set `E2E_PROOF_DIR` to an existing folder, as in `E2E_PROOF_DIR=$HOME/antelope-cloud-proof pnpm e2e`.

No test calls a real Antelope Cloud. The backend tests and the e2e run talk to a mock API, `src/test/mock-cloud.ts`, which records the method and path of every request it receives. Unknown routes answer 404 with `{ "error": "not_found" }`. It answers these Cloud API routes:

| Route | What it does |
| --- | --- |
| `GET /api/cloud/health` | Answers the health answer the tests set, `{ "status": "ok", "revision": "mock-revision" }` at start |
| `POST /api/cloud/cli/device` | Issues a new device code with the user code `MOCK-CODE`, a 1 s polling interval and a 15 min expiry |
| `POST /api/cloud/cli/token` | Answers 400 `authorization_pending` until the device code is decided, then a token for the workspace `Acme` once, `access_denied` or `expired_token`. A code traded already, or unknown, answers 400 `invalid_grant` |
| `GET /api/cloud/projects/` | Lists the workspace's projects, `acme-shop` at start, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}` | Answers one project, or 404, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/resources` | Answers the databases the environment runs, `[]` at start. 404 for an unknown project or environment, 401 for a token it did not issue |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan` | Takes `{ "modules": [...] }` and answers the plan: what it would create, what already runs, what it cannot provide, the cost, the limits and the refusals of the workspace's tier. It knows the modules of its catalog (see `src/test/mock-cloud-resources.ts`) and ignores the others |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan/apply` | Creates what the plan lists and answers `{ created, plan }`. Answers 409 with the error key of the plan's first refusal, such as `cloud.errors.resources.over_service_limit`, before any write, and 503 with `Retry-After` while it is set busy |
| `GET /api/cloud/projects/{id}/environments/{env}/variables` | Lists the variables of the environment's services. A secret's value is null, and so is the value of a variable that follows a published secret |
| `PUT /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Sets `{ value, secret? }`: 400 `invalid_value` for an empty value, 409 `variable_wired` for a variable that follows a resource. A new key is a secret unless `secret` is `false`; a held key keeps its kind |
| `DELETE /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Removes the variable, or answers 404 |
| `GET /api/cloud/projects/{id}/deployments` | Lists the project's deployments, newest first, filtered by `environmentId` and `status`. Answers 404 after `setProjectRoute(false)`, as the Cloud does until it ships the route |
| `GET /api/cloud/projects/{id}/environments` | Lists the project's environments, each with the deployment it serves and its latest one |
| `GET /api/cloud/projects/{id}/environments/{environmentId}` | Answers one environment, or 404 |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/health` | Answers each service's runtime as `running`, or `sleeping` after `setSleeping` |
| `GET /api/cloud/services/{id}/deployments` | Answers the service's active builds and revisions, each with its build's branch and commit |
| `POST /api/cloud/services/{id}/deployments/{revisionId}/rollback` | Moves the service back to the revision. Once every service of the environment runs one earlier deployment's revisions, it records a `rollback` deployment that serves them. Answers 409 for a revision it cannot go back to |
| `GET /api/cloud/services/{id}/logs` | Streams the service's lines as server-sent events from the line after `Last-Event-ID`, then each new one. Answers `not_deployed` for a service that runs no revision |
| `GET /api/cloud/deployments/{id}` | Answers one deployment, its builds and why it failed |
| `GET /api/cloud/deployments/{id}/progress` | Streams the deployment's status as server-sent events until it ends |

At start, on `production`, the `web` service follows the `MONGO_URL` secret the `worker` service publishes as `MONGODB_URL`, and holds a plain `STRIPE_PUBLISHABLE_KEY` and a secret `STRIPE_SECRET_KEY`; `worker` holds a plain `MONGODB_URL` of its own. On `preview`, `web` holds a secret `STRIPE_SECRET_KEY`. The variables routes answer 401 to a token the mock did not issue, and 404 for a project, environment or service it does not have.

Every deployment, environment and log answer comes from one story, `src/test/mock-cloud-story.ts`: on preview, #3 failed its build, #4 serves and #5 builds; on production, #2 served before #3, which serves, and #4 failed its health check.

The backend tests drive it in process. The e2e run starts it as its own process, `src/test/mock-cloud-cli.ts`, and drives it over HTTP:

| Route | What it does |
| --- | --- |
| `GET /__mock/requests` | Answers `{ "requests": ["GET /api/cloud/health"] }`, the requests received so far |
| `POST /__mock/health` | Sets the health answer to `{ "kind": "ok", "revision": "abc123" }` or to `{ "kind": "error", "status": 503 }` |
| `POST /__mock/device` | Decides the last device code: `{ "decision": "approve" }`, `"deny"` or `"expire"` |
| `POST /__mock/projects` | Sets the workspace's projects: `{ "projects": [...] }` |
| `POST /__mock/slow-down` | Answers the next token trades with 429 `slow_down`: `{ "times": 1 }` for one |
| `POST /__mock/revoke` | Answers 401 to every token issued so far |
| `POST /__mock/resources` | Sets the databases an environment runs: `{ "environmentId": "env-production", "resources": [...] }` |
| `POST /__mock/tier` | Sets the tier of the workspace's plan, `"pro"` at start: `{ "tier": "free" }` makes a preview environment, a third service and a second database refuse as the Free plan does |
| `POST /__mock/catalog` | Replaces the catalog of modules that need a database: `{ "entries": [...] }`. At start it holds `@antelopejs/mongodb`, `@antelopejs/redis` (from the Hobby tier), `@antelopejs/mysql` (from Pro) and `@antelopejs/postgres`, which it does not offer |
| `POST /__mock/apply-busy` | Makes the apply answer 503, as when another apply holds the lock: `{ "busy": true }` |
| `GET /__mock/variables` | Answers `{ variables, published, revealSecrets }`, secret values included |
| `POST /__mock/variables` | Replaces the variables state. `revealSecrets: true` makes the variables list answer secret values, as a cloud breaking its contract would |
| `POST /__mock/reset` | Forgets the requests, codes and tokens, and restores the default health answer, projects, resources, tier, catalog, variables, deployments and answers |
| `POST /__mock/deployments/advance` | Moves a deployment to a status: `{ "deploymentId": "dep-preview-5", "status": "succeeded" }` |
| `POST /__mock/deployments/log` | Appends a line to a service's logs: `{ "serviceId": "svc-production-web", "level": "error", "message": "…" }` |
| `POST /__mock/deployments/end-logs` | Ends a service's log streams for good: `{ "serviceId": "…" }` |
| `POST /__mock/deployments/drop` | Ends every open stream as a network drop would; `{ "outage": true }` also answers 503 to log reads until `restore` |
| `POST /__mock/deployments/restore` | Answers log reads again after an outage |
| `POST /__mock/deployments/sleep` | Scales a service to zero or wakes it: `{ "serviceId": "…", "sleeping": true }` |
| `POST /__mock/deployments/busy` | Answers the next log reads with 429 and `Retry-After: 30`: `{ "times": 1 }` |
| `POST /__mock/deployments/fail-rollbacks` | Answers a service's next rollbacks with 500: `{ "serviceId": "…", "times": 1 }` |
| `POST /__mock/deployments/project-route` | Serves the project deployments route, or answers it with 404: `{ "available": false }` |

The backend tests of the Resources page need modules to plan for. `ajs module test` takes the module's folder as the project folder and reads the project's modules from the `antelope.config.ts` it finds there, so those suites write one before each test and remove it after (`src/test/helpers/project.ts`). The file is ignored by git. The e2e run reads the playground's own `antelope.config.ts`.

The backend tests can also hold answers back in process, with `setLatency({ device, token })`: the device route's answer, and the answer that hands out a token, arrive that many milliseconds after the mock decided them. They read the variables the mock holds, secret values included, from its `variables` property. In process, `deployments` holds the same controls as `/__mock/deployments/*`, plus `set(deployments)` to replace the story and `setLaterPages(mode)` to make the project route refuse, repeat, empty or ignore the cursor of the pages after the first, and records `rollbacks`, `logReads` and the `openStreams`.

## Keep non-production hosts out

The repository will become public. `pnpm leaks` fails when the working tree, the `pnpm pack` tarball, or any commit message or added line reachable from `HEAD` names one of these hosts:

- a host with `staging` in its name;
- a Kubernetes in-cluster service host: under the cluster-local domain, or a URL host ending in `.svc`;
- an `antelopejs.cloud` subdomain other than `api.antelopejs.cloud`.

A host is the host of a URL, or a dotted name without a scheme under `antelopejs.cloud`, `antelopejs.com`, `antelopejs.io` or the cluster domain. Any other dotted name without a scheme may be code or a file name (`environments.staging.app`, `vite.config.staging.ts`), so the check skips it: write a third-party host as a URL to have it checked. The bare `antelopejs.cloud` passes, and so does the word `staging` alone, as in `env/staging`. The check prints one line per finding, with the file, the line and the host, and prints nothing when it passes. `scripts/check-leaks.mts` and its test name forbidden hosts on purpose, so the scan skips those two files and no other.

### Known limits

- A third-party staging host written without a scheme passes (`staging.acme.dev`). Its URL form fails.
- A code property chain that ends with the cluster-local domain's two labels fails, because every name under that domain is a host to the check.
- A name whose last label is `svc` is checked only as a URL host. Without a scheme it may be code, such as a `svc` property.
- The scan skips its own script and test file entirely, so a real host added to either one passes.

## Build a stubbed page

`src/pages/navigation.ts` holds the sidebar as one table. An entry with a `stub` text is registered as an empty state. To build one of those pages:

1. Remove the `stub` field of its entry in `src/pages/navigation.ts`.
2. Add `src/pages/<id>.ts`, with a page class that extends `PageController("<id>", navigationEntry("<id>"))`.
3. Import the new file in `construct()` in `src/index.ts`.

`navigationEntry` accepts only the ids of entries without a `stub`, so the compiler rejects a page file for an entry that is still a stub. The entry keeps the page's label, icon, group and position.

## Publishing

Unpublished changes lists the files of the working copy that differ from the latest version: tracked and untracked files, without the ignored ones. It reads them through a copy of the user's index, so it never stages anything and git hashes only the files that changed. Its form publishes them as the next version. Versions lists every published version, and a version's page shows its release notes, its files and commits since the published version before it, and the environments it is on.

A version counts as published once origin holds its `release/v<N>` tag, the same tag object as the local one. The latest version is the newest published one. A local release tag that origin lacks, such as the one a refused push leaves, is pending: its commits stay unpublished, and the Changes page and the navbar panel say that the tag is saved locally and has not reached origin. Versions does not list it, and its page answers 404, as for a version that does not exist. While origin does not answer, every local version counts as published.

Publishing works on the git repository that one option names:

| Option | Default | What it does |
| --- | --- | --- |
| `repositoryPath` | The folder the process runs in | Root of the project's git work tree. A relative path resolves against the process's folder. |

The folder must be the root of a work tree, with an `origin` remote that answers, and HEAD must be on a branch other than an `env/*` one. Otherwise the page says why, and a publish is refused. The playground sets the option from `ANTELOPE_CLOUD_REPOSITORY`, else to `playground/.antelope/sandbox-repo`, which is no repository, so the playground never pushes to this module's origin.

A publish checks the repository and reads origin's refs, then runs four steps:

1. Commit: `git add --all`, then `git commit` as the signed-in DMS user. The step is skipped when the working copy has nothing to commit.
2. Tag: an annotated `release/v<N>` tag, N one more than the highest release tag, local or on origin. The tag message is the version name, "Version <N>" when left empty, then the release notes. The step is skipped when the publish pushes a pending version again.
3. Move: `git branch -f env/<name>` to the commit.
4. Push: the branch, the tag and `env/<name>` to origin in one `git push --atomic`.

Antelope Cloud builds what `env/<name>` points to. One publish runs at a time. Production is never a target: it only receives promoted versions.

After a refused push, the next publish picks its version from where HEAD stands:

- HEAD is the pending version's commit and the working copy is clean: the publish skips the commit and the tag, then moves `env/<name>` and pushes that version's existing tag. The request needs no commit message, and its version name and release notes are not used: the form asks only for the environment. Any other publish needs a commit message.
- HEAD moved, for example after `git pull` merged origin's commits, or the working copy has edits: the publish commits them if any, then tags HEAD as a new version, numbered past every release tag, local or on origin. The pending tag stays in the local repository as it is and is never pushed, moved or deleted.

The pending tag names a commit without the commits origin added, so pushing it as the version an environment runs would ship a commit that is not HEAD. A tag is never moved, so the pulled HEAD takes the next number.

These rules hold:

- Only an `env/*` branch moves past a non-fast-forward, through `--force-with-lease` against the commit origin held when the publish began. No refspec carries `+`, since git lets `+` override the lease.
- A tag is never forced or replaced. The tag step fails when `release/v<N>` exists locally or on origin.
- A refused push changes nothing on origin, since it is atomic. The publish then says, for each ref, whether origin holds what it pushed. The commit and the tag stay in the local repository.
- When origin refuses the work branch because it holds commits this copy lacks, the failure says so: "origin has commits on develop that this copy does not have. Pull them, then publish again." Any other failure names the step and git's first error line, as in "The push failed: refs/heads/env/preview [rejected] (stale info)". The step's log keeps git's whole output.
- The pages list origin's branches and release tags only, and reuse them for 30 s per repository. They list them again as soon as origin's URL changes. A publish lists them afresh before it starts and after a refused push, and the next page read after a publish lists them again.
- Git runs with no shell and no terminal prompt. On Linux and macOS, git runs without the DMS's terminal, and ssh may not open a password dialog unless `SSH_ASKPASS_REQUIRE` says otherwise, so ssh fails rather than ask for a passphrase or a host key. The ssh the user configures (`core.sshCommand`, `GIT_SSH_COMMAND`, `~/.ssh/config`, an agent) still applies. A git call past its time limit is asked to stop, so it can remove its lock files, and killed 5 s later; git calls still running when the DMS exits are stopped too. A push may run for 15 minutes; any other git call is stopped after 60 s. Logs hide the user and password a URL carries.

The backend tests publish to a working repository with a bare repository as its origin, both rebuilt for each test.

## Package release

The package is private (`"private": true`) and the repository has no release workflow, so nothing publishes it.

## License

[Apache-2.0](./LICENSE)
