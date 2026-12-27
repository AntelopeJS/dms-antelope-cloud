# Contributing to AntelopeJS

Search existing issues before opening a new one, and discuss substantial behavior changes in an issue first. Follow the [Code of Conduct](https://github.com/AntelopeJS/.github/blob/main/CODE_OF_CONDUCT.md) and report vulnerabilities privately through the [security policy](https://github.com/AntelopeJS/.github/blob/main/SECURITY.md).

## Development

1. Create a focused branch from `main`.
2. Set up the playground as [Run the playground](#run-the-playground) says, keeping both pnpm lockfiles intact.
3. Make the smallest change that solves the problem.
4. Run `pnpm run checks`, `pnpm build`, `pnpm frontend:verify`, `pnpm test:backend`, `pnpm e2e` and `pnpm leaks`.
5. For runtime changes, run the playground with `pnpm dev` and `pnpm frontend:dev` and check the affected page in the browser.

Keep backend code in `src/`, frontend code in `frontend-vue/` and development infrastructure in `playground/`. Never commit `.env` files, generated runtimes, credentials, local data or a non-production cloud host. [`scripts/README.md`](./scripts/README.md) lists the hosts `pnpm leaks` refuses.

## Where the code lives

```text
src/
├── index.ts                 # lifecycle: parses the options, and loads the rest only when a secretKey is set
├── lifecycle.ts             # the configured module: registers pages, the table and the frontend
├── configured.ts            # whether the project set a secretKey, and what the module prints when it did not
├── config.ts                # the module options: apiUrl, secretKey, repositoryPath, promotionFollow and managed
├── cloud-status.ts          # the health probe and the rows the Connection page shows
├── connection/              # the stored sign-in, its encryption, the device-flow poller, the refusals, the page's content
├── environments/            # the release pipeline, promotion, creation and deletion, the app's address, what each service is, the Environments page's content
├── dashboard/               # the dashboard service: its Dockerfile, its creation, its address, the repair action
├── variables/               # the Variables rows, the project config read, the values AntelopeJS Cloud can decide, the page's content, dialogs and writes
├── git/                     # the repository: changes, versions, environments and the publish
├── overview/                # the Overview page's content
├── setup/                   # the stored plan, the six steps, the apply and its rollout, the First-run setup page's content
├── deployments/             # the deployment lifecycle table, the Cloud reads, the follower, rollback, the blocks' content
├── logs/relay.ts            # the Logs page's stream: one Cloud log stream relayed as server-sent events
├── pages/navigation.ts      # the sidebar table: groups, pages, stub texts
├── pages/slugs.ts           # the URL slugs of the module's pages
├── pages/*.ts               # one file per built page: its blocks and its routes
├── resources/               # the project's modules, the one read of an environment, the plan, the apply, the database connections, the page's content
└── test/                    # backend tests, the mock cloud API, the test harness
frontend-vue/                # the module's Vue frontend package: the Publishing components, the navbar chip, the log viewer, the English texts
playground/                  # the development project that runs the module
e2e/                         # the e2e suite: its config, one feature file and one journeys module per feature, and the e2e kit's Playwright config
docs/                        # the module's guide, published on the DMS site
scripts/check-leaks.mts      # the leak check
scripts/check-product-name.mts # the product-name check
```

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

Open the URL the dashboard prints, complete onboarding to create the owner, then open **AntelopeJS Cloud** under **Modules**. The backend listens on port 5010 and the dashboard on port 3001.

The playground reads its options from these environment variables:

| Variable | Option | When unset or empty |
| --- | --- | --- |
| `ANTELOPE_CLOUD_API_URL` | `apiUrl` | The playground talks to the production API. |
| `ANTELOPE_CLOUD_SECRET_KEY` | `secretKey` | The playground uses a development-only key. |
| `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID` | `managed` | With both unset or empty, the playground signs in with a device code. |
| `ANTELOPE_CLOUD_REPOSITORY` | `repositoryPath` | The playground uses `playground/.antelope/sandbox-repo`, which is no repository, so the playground never pushes to this module's origin. |

### Run it against the mock cloud API

1. Build the mock with `pnpm build:test`.
2. Start it with `node dist-test/test/mock-cloud-cli.js --port 4010`.
3. Start the backend with `ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev`.

To try the managed connection, also set `ANTELOPE_CLOUD_TOKEN=mock-managed-token` and `ANTELOPE_CLOUD_PROJECT_ID=prj-acme-shop`. [`src/test/README.md`](./src/test/README.md) lists the routes the mock answers.

## Check a change

| Command | What it runs |
| --- | --- |
| `pnpm run checks` | Typecheck, lint, format, knip, `pnpm test`, size, suppression and sync checks |
| `pnpm test` | The Vitest suite of `frontend-vue/` |
| `pnpm test:backend` | Builds the module and `src/test/`, then `ajs module test` boots the module with the playground's providers on an in-memory MongoDB |
| `pnpm test:backend:shard <index> <total>` | The same build, then shard `<index>` of `<total>` of the backend test files, split by the seconds `scripts/backend-shard-times.json` records per file. CI runs the backend tests as three shards. `node scripts/backend-shard.mts <index> <total> --list` prints a shard's files |
| `pnpm backend-shard:test` | The `node:test` suite of the shard split |
| `pnpm e2e` | Builds the mock cloud API, then runs `playwright test -c e2e` through the `@antelopejs/dms/e2e` kit: Playwright starts the mock cloud API, the kit starts one run of the playground with its own MongoDB, ports and built dashboard, and each journey of `e2e/journeys/` drives the dashboard in Chromium on a fresh database. `pnpm e2e --grep @smoke` runs the set a pull request runs |
| `pnpm leaks` | The leak check |
| `pnpm leaks:test` | The `node:test` suite of the leak check |
| `pnpm product-name` | Fails on any tracked text that names the product other than "AntelopeJS Cloud". `pnpm lint` runs it |
| `pnpm product-name:test` | The `node:test` suite of the product-name check |
| `pnpm build` | Compiles the published module to `dist/`, without the tests |
| `pnpm frontend:verify` | Builds and type-checks the frontend against the installed DMS |

Before the first `pnpm e2e`, install Chromium with `pnpm exec playwright install chromium`. The run takes free ports of its own, so it runs beside `pnpm dev` and `pnpm frontend:dev`. Only its mock cloud API listens on the fixed port 4010, so stop a mock you started there. The first run builds the dashboard, which takes a few minutes. A later run reuses that build from `~/.cache/dms-e2e/frontend` while its inputs are unchanged. Each journey records its checks and a screenshot of each step under `evidence/<feature>/<journey>/` of the run's folder, along with the run's logs. The run's folder is in `DMS_E2E_RUNS`, the system temp folder's `dms-e2e/` by default.

CI picks the journeys by event. A pull request runs the `@smoke` journeys, or all of them once it carries the `ci:full` label. The merge queue and a manual dispatch run all of them, and a push to `main` runs none. A pull request without that label splits its journeys across two jobs with Playwright's `--shard`, every other run across four. The kit cuts the shards by the seconds `e2e/test-weights.json` records per journey, and counts a journey the file does not name as the median. The nightly run merges the shards' reports.

No test calls a real AntelopeJS Cloud. Point the module at the mock in `src/test/mock-cloud.ts`, and give the mock a route when a page needs a new cloud endpoint.

## Build a stubbed page

`src/pages/navigation.ts` holds the sidebar as one table. An entry with a `stub` text is registered as an empty state. To build one of those pages:

1. Remove the `stub` field of its entry in `src/pages/navigation.ts`.
2. Add `src/pages/<id>.ts`, with a page class that extends `PageController("<id>", navigationEntry("<id>"))`.
3. Import the new file in `registerPages()` in `src/lifecycle.ts`.

`navigationEntry` accepts only the ids of entries without a `stub`, so the compiler rejects a page file for an entry that is still a stub. The entry keeps the page's label, icon, group and position.

## Commits and pull requests

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit and pull request titles. Explain the problem, link the relevant issue, call out breaking changes and provide the commands or runtime checks you used to verify the result.

## Release the package

`.github/workflows/release.yml` publishes the package to npm as `@antelopejs/dms-antelope-cloud`, public and with provenance:

- A run by hand from `main` publishes the stable version `release-version` names, from the commit whose full SHA `release-commit` gives. Without a version it publishes nothing.
- A run by hand with `preview`, from `main` or a `work/*` branch, publishes a preview under the npm dist-tag `next`.
- A pull request that carries the `preview` label publishes a preview to pkg.pr.new, not to npm, on each push.

The workflow runs the organisation's public release workflow, which publishes through npm trusted publishing (OIDC), so the repository holds no npm token. `release-it` bumps the version, writes `CHANGELOG.md` from the commits since the last `v*` tag, tags the release and creates the GitHub release.

What a release ships is the `files` list of `package.json`: `dist/`, the sources of the Vue frontend, `README.md` and `LICENSE`. On every pull request, `pnpm leaks` unpacks the `pnpm pack` tarball and fails on a non-production host in it.

### Publish the first version

The first version cannot go through the workflow, because npm configures a trusted publisher only on a package that exists. An owner of the `@antelopejs` scope does these steps once:

1. Publish the first version by hand from a clean checkout of `main`. Run `pnpm install --frozen-lockfile`, then `npm publish --access public --provenance=false`. Only CI can produce a provenance statement, so that one publish goes without it, and the flag overrides `publishConfig`.
2. Tag that commit `v<version>` and push the tag. The workflow reads the changelog from the last `v*` tag.
3. In the package's settings on npm, add the trusted publisher: repository `AntelopeJS/dms-antelope-cloud`, workflow `release.yml`, environment `npm-publish`.
4. Give the repository the `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` secrets that the release workflow pushes its commit and tag with.
