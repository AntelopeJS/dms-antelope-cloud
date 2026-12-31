# AntelopeJS Cloud DMS module

`@antelopejs/dms-antelope-cloud` is the DMS module `antelope-cloud`, shown as "AntelopeJS Cloud" in the sidebar. It connects a DMS project to AntelopeJS Cloud and publishes it. Its frontend package is `@antelopejs/dms-antelope-cloud-frontend-vue`, with the component prefix `AntelopeCloud`. The package is published to npm by `.github/workflows/release.yml`, which a maintainer dispatches for a stable version (CONTRIBUTING.md, "Release the package"). An agent never publishes, dispatches that workflow, adds the `preview` label or pushes a `v*` tag.

## Layout

- `src/` is the backend module: `index.ts` holds the lifecycle, `pages/` the DMS pages, and `frontend-module.ts` the frontend registration that `dmsFrontend` in `package.json` names for `ajs dms`. Keep that file free of runtime imports beyond Node built-ins and `configured.ts`, which imports nothing: `ajs dms` loads it without the backend. Register the frontend in `startModule()` after DMS connects.
- A project that sets no `secretKey` does not run the module (`docs/1.introduction.md`, "Where the module runs"). `index.ts` imports only `config.ts`, `configured.ts` and the logging interface, and loads `lifecycle.ts` once the key is set: importing `lifecycle.ts` or a page declares the module's table and routes, so nothing `index.ts` imports statically may reach them.
- `src/pages/navigation.ts` registers the module and holds the sidebar as one table of groups and pages. A page not built yet is an entry with a `stub` text. To build it, remove the `stub`, add a page file that takes its options from `navigationEntry(id)`, and import that file in `registerPages()` in `src/lifecycle.ts`.
- `src/config.ts` parses the `apiUrl` option once, in `construct()`. Code after it reads `cloudSettings()` and does not validate again.
- `src/test/` holds the backend tests that `pnpm test:backend` runs with `ajs module test`, their harness `harness.ts`, and the mock AntelopeJS Cloud API `mock-cloud.ts`. `tsconfig.json` leaves `src/test/` out of the published build: `src/test/tsconfig.json` compiles it to `dist-test/`.
- `e2e/` holds the journeys that `pnpm e2e` runs on the playground through the `@antelopejs/dms/e2e` kit: `e2e/journeys/<feature>.mjs` exports a feature's journeys, and `@smoke` on a journey puts it in the set a pull request runs. `e2e/journeys.config.ts` names the playground and the smoke feature, and `e2e/features/<feature>.md` lists the feature's journeys: the kit runs one journeys module per feature file, so a new feature needs both.
- `frontend-vue/` is the Vue frontend, a pnpm workspace package with its own lockfile (`shared-workspace-lockfile=false`). ESLint, Prettier and Vitest own it, not oxlint and oxfmt. Keep `CustomComponent` names aligned with its `componentPrefix` and registration names, and its `engines` range on `@antelopejs/dms-frontend` including the root devDependency's version and capped below the next minor: the loader refuses the module outside it. Use stock DMS blocks first: a custom component is for a block the DMS lacks, and it lands with its Vitest test.
- `playground/` is the development host, not part of the published package. Keep DMS providers and development credentials there. The frontend scripts run from `playground/` so the loader finds the backend's `.antelope` discovery files.

Module pages require platform-owner access.

## Cloud access in tests

No test and no CI job calls a real AntelopeJS Cloud. Point the module at `src/test/mock-cloud.ts`, and give the mock a route when a page needs a new cloud endpoint.

The repository is public. Never write a non-production cloud host in code, tests, fixtures, docs or commit messages. `pnpm leaks` fails on a host with `staging` in its name, a Kubernetes in-cluster service host, and an `antelopejs.cloud` subdomain other than `api.antelopejs.cloud`. The word `staging` alone, as an environment name, is fine. A test that needs a forbidden host uses a made-up one under `example.test`.

## Checks

Finish every change with `pnpm run checks`: typecheck, lint (oxlint, the frontend's ESLint with the DMS design rules, Prettier and `dms-no-suppressions`, and `pnpm product-name`, which fails on any tracked text that names the product other than "AntelopeJS Cloud"), format, knip, `pnpm test` (the frontend's Vitest suite), size and sync, printing only what failed. `prepare` installs the hooks only inside a git work tree: in a new project, run `pnpm install` again after `git init`.

`pnpm run lint:design` runs the frontend's ESLint alone, which checks `frontend-vue/` against the DMS design system (`dms.configs.recommended` from `@antelopejs/dms-eslint-plugin`). The check fails on a raw HTML control, a hard-coded colour, a CSS variable the design does not name, or a size off the type, spacing, radius, or shadow scale. Each message names the atom or token to use instead. After you write or change a file in `frontend-vue/`, run `pnpm run lint:design` and fix every finding.

A design-lint finding is fixed, never recorded: no `eslint-suppressions.json` exists in this repository, and `dms-no-suppressions`, which the frontend's lint runs, fails when one does anywhere in the repository. Never run `eslint --suppress-all` or `--prune-suppressions`, and never add an `eslint-disable` for a `dms/*` rule.

`pnpm run checks` does not cover these; CI runs all but the last:

- `pnpm build`, which compiles the published module to `dist/`.
- `pnpm frontend:verify`, which builds and type-checks the frontend against the installed DMS without a backend.
- `pnpm test:backend`, the backend tests on an in-memory MongoDB.
- `pnpm e2e`, the Playwright tests on the playground.
- `pnpm leaks:test` and `pnpm leaks`, the leak check and its tests.
- The running module: start `pnpm services:up`, `pnpm dev` and `pnpm frontend:dev`, then check the affected page in the browser.

## DMS guidance

For DMS architecture, page or component changes, load the `dms`, `dms-module` and `dms-pages` skills shipped with the installed `@antelopejs/dms` package. For frontend SDK changes, read the [frontend module guide](https://dms.antelopejs.com/docs/frontend/frontend-modules); for the development workflow, use `dms-project` and this repository's CONTRIBUTING.md. The module's guide lives in `docs/`, one Diátaxis mode per page, and the DMS site publishes it.

If these skills are missing, install the [AntelopeJS agent skills plugin](https://github.com/AntelopeJS/agent-skills). Claude Code can run `/antelopejs:sync-skills`; Codex can run `npx -y github:AntelopeJS/agent-skills sync --target codex` from the module root after dependency installation.

<!-- antelopejs-guardrails:start -->
<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->

## Guardrails

CI runs `pnpm run checks` in full on every pull request and reports what failed. The commit hook formats and lints the staged files. Locally, check only what you touched, one test file and not the suite, as the [`verify-changes`](.agents/skills/verify-changes/SKILL.md) skill says.

### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, `@ts-expect-error <reason>`, `SAFETY: <reason>` above a type assertion, and license or tool directives. A reason states what the code does now.

### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.

### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.

### Public surface

Never remove a public option, export, prop, route or feature that works because none of our repos uses it. Only a true duplicate or something with no effect may go, at a breaking version with an upgrade note.

### Suppressions

`guardrails.suppressions.json` caps lint directives, `@ts-expect-error`, `SAFETY:` comments and rules a lint config turns off. Over a cap, fix the code or remove another suppression of that kind; only the operator raises a number. After removing suppressions, run `pnpm run suppressions:update` and commit the file.

### Budgets

`guardrails.budgets.json` holds performance budgets, every number a ceiling the tests read. Bring a measurement back under its budget; a pull request that raises one fails `checks` unless a commit message or the pull request body has a `Budget-Raise: <reason>` line. A `perf` pull request adds or lowers a number, a count sooner than milliseconds, or its body has a `Budget: none, <reason>` line.

<!-- antelopejs-guardrails:end -->
