---
name: verify-dms-antelope-cloud
description: "Drive the AntelopeJS Cloud DMS module (Connection, First-run setup, Unpublished changes and Versions, Environments, Overview, Resources, Variables, Deployments and Logs) the way the platform owner does, through the repository's e2e journeys and a live run against the mock cloud API, and report a verdict with evidence. Use to prove a change to AntelopeJS/dms-antelope-cloud works before merge, or to verify a PR."
---

# Verify dms-antelope-cloud

The user of this module is the platform owner of a DMS: they open **Modules → AntelopeJS Cloud**, connect the workspace, set a project up, publish, and follow deployments. You drive those pages in a browser, through the journeys, and judge what they show. `e2e/journeys/<feature>.mjs` exports the journeys of one feature, and its feature file lists them by id; a feature with none says so.

The `@antelopejs/dms/e2e` kit runs the journeys as a Playwright suite (`verify.config.ts` names the playground and the journeys folder). Its global setup starts one `dms-control up --prepare` run of the playground, with its own MongoDB, ports and built dashboard; each journey gets a fresh database with an onboarded owner, and records its steps as checks with a screenshot each.

No run reaches a real AntelopeJS Cloud. The backend talks to the mock cloud API (`src/test/mock-cloud.ts`), which `e2e/playwright.config.ts` starts on port 4010 before the run, and whose address the run's backend inherits. When a journey needs a cloud endpoint or state the mock lacks, add it to the mock and to its README table, then write the journey.

## Launch

From the repository root, on the Node version `.nvmrc` names, after `pnpm install`:

```bash
pnpm exec playwright install chromium    # once per machine
pnpm e2e                                 # every journey
pnpm e2e --grep @smoke                   # the set a pull request runs
pnpm e2e --grep "<id>|<id>"              # some journeys, by id
pnpm exec playwright test -c e2e --list  # the journeys, without a run
```

`pnpm e2e` builds the mock cloud API, then Playwright starts it on port 4010 and the kit's global setup installs, builds and starts the run on free ports of its own, and drives Chromium with one worker. A file argument such as `journeys.spec.ts` selects nothing: Playwright places every journey in the kit's own file, so select with `--grep`. Stop a mock you started on 4010 first. Nothing outside the machine is called.

## Plan

```bash
git diff --name-only origin/main...HEAD
```

Match each changed file against the `covers:` globs of [features/](features/README.md), or let `node_modules/.bin/dms-control plan` do it. Run the journeys of every feature a file matches, plus `smoke`. A changed file under `src/`, `frontend-vue/app/`, `frontend-vue/i18n/`, `frontend-vue/dms.frontend.ts` or `playground/` that no feature covers fails the verdict: add the feature entry in the same PR. `dms-control map` lists such files, and `pnpm test:backend` runs it. A change to a shared file (the `shared` list of `verify.config.ts`: the package manifests and lockfiles, `tsconfig.json`, `antelope-lock/**`, `playground/antelope.config.ts`, `src/test/mock-cloud*.ts`, the e2e helpers and configuration, `verify.config.ts`) runs every feature.

## Live run

The journeys drive the mock. A live run is the one thing they cannot do: start the module the way an owner does, and look at the pages. Its non-browser checks are backend tests too: [module.md](features/module.md) names them.

```bash
pnpm build && pnpm build:test
node dist-test/test/mock-cloud-cli.js --port 4010 &           # the mock cloud API
pnpm services:up
ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev         # backend, port 5010
pnpm frontend:dev                                             # dashboard, port 3001
```

**Always set `ANTELOPE_CLOUD_API_URL`.** Without it the playground talks to the production AntelopeJS Cloud API, which no verification may call. Complete onboarding at the dashboard URL, open **Modules → AntelopeJS Cloud**, and open each page the diff touches. `POST /__mock/<control>` puts the mock in the state a page needs (the README lists the controls), and `GET /__mock/requests` shows what the backend asked it. Stop what you started: `kill` the mock and both servers, then `pnpm services:down`.

## Evidence

- Each journey writes `evidence/<feature>/<journey>/` in the run's folder under `DMS_CONTROL_RUNS` (the system temp folder's `dms-control/` by default): one numbered folder per step with its `checks.json` and a `screenshot.png` of the owner's page, the API calls it made, and `result.json`. The run's `logs/` hold the backend's and the dashboard's logs. Read the screenshots of the pages you judge: a passing check proves only what it asserts.
- A failed journey attaches the failing step's screenshot and the backend log to the Playwright report and keeps its trace under `e2e/test-results/`; `pnpm exec playwright show-trace <trace.zip>` opens it. CI uploads `e2e/playwright-report/`, `e2e/test-results/` and the run's evidence and logs when the job fails.
- A live run has no evidence folder: record the pages you opened and what each showed in your reply.

## Findings

A journey that finds a product defect is not fixed in the journey's pull request, and is never skipped. It asserts the behaviour the docs promise, and its `knownFailures` maps the name of the failing check (a step's label) to the finding: the suite stays green while the defect stands, and the check fails once someone fixes it, asking to remove the entry. The feature file lists the finding under **Findings**: where it shows, what the page does, what the docs say. A finding fails a verdict only when the diff touches its feature.

## Verdict rules

1. **Run every feature whose `covers:` globs the diff touches, plus `smoke`.** Run each of their journeys: a journey that stopped at a failed step leaves the steps after it unjudged, and a journey not run counts as failed.
2. **An uncovered surface fails the verdict** (see Plan).
3. **Every journey of a feature in the run must pass.** Findings pass as known failures; a `knownFailures` check that starts passing fails the run and says the finding is fixed.
4. **Docs.** Read each `docs:` page of the touched features against what the journeys and the live run showed. A README sentence the pages contradict fails the verdict.
5. **Backend and frontend suites.** `pnpm run checks`, `pnpm test:backend` and `pnpm frontend:verify` must pass; they cover what no browser reaches. CI runs them too.
6. **Result.** FAIL when a rule fails. NOT VERIFIED when a journey could not start (Chromium missing, port 4010 taken, a run that did not boot): never PASS. PASS+NOTES when everything required ran and passed and the judgement lists something not driven or for the owner to look at. PASS otherwise.

Report the verdict, the journeys you ran, and what you saw, in your own reply, from a thread that did not write the change.

## Adding a journey

1. Add it to `e2e/journeys/<feature>.mjs` as an entry `{ id, title, entryPoint, tag?, knownFailures?, run(ctx) }`. In `run`, `ownerTab(ctx)` opens the owner's tab, whose `page` is a Playwright page, and `step(ctx, "<state>", body)` from `e2e/support.mjs` records each state as a check that ends the journey when an assertion fails. Name the wrong implementation it fails on in its title or in the feature file's journey list. A journey is worth keeping only when it fails on the code it guards: run it against that code (`git checkout <commit>~1 -- <file>`, then `git checkout HEAD -- <file>`) and keep the failing output.
2. Set the state through the mock's `/__mock/*` controls (`mock(...)` in `e2e/support.mjs`), not through the module's code. Drive the page through the dashboard.
3. List it by id in its feature file with the pull request it guards. `@smoke` goes on a journey of a few seconds that needs no watch backend, base backend, backend without standby or dev dashboard; about five carry it.
4. Check it with `pnpm exec playwright test -c e2e --list` and `node_modules/.bin/dms-control map`, then run it with `pnpm e2e --grep <id>`.

## Gotchas

- The kit serves a built dashboard: the first run builds it, which takes minutes, and later runs reuse the build while its inputs are unchanged.
- Each journey starts on a fresh database with the owner "Verify Admin" onboarded, and signed out of the cloud. The mock is one process for the whole run: start a journey from `mock("reset")`.
- Publishing journeys build a repository under the system temp folder (`E2E_PROJECT`) with a bare repository as origin. A journey that needs a GitHub remote uses `newGitHubRepository`, which maps `https://github.com/acme/acme-shop.git` to the bare repository, so every push stays local. The mock cannot see a push: deliver it with `POST /__mock/push`.
- Statuses of a deployment move only when a journey calls `POST /__mock/deployments/advance`.
- The playground runs in production mode under the kit: it reads `PORT`, `MONGO_URL`, `MONGO_DATABASE`, the SMTP port and the secrets `dms-control` sets, and skips its build under `DMS_PREBUILT`. `pnpm dev` sets none of them.
- Never write a non-production cloud host in a journey: `pnpm leaks` fails on it. A journey that needs one uses a made-up host under `example.test`.

## Not driven

List these under `notVerified` in every verdict:

- a real AntelopeJS Cloud: the mock answers the routes the module calls, so a contract drift between the mock and the Cloud shows in no run;
- a module run that sets no `secretKey` beyond the backend tests [module.md](features/module.md) lists: the playground always sets one;
- a published npm package: the release workflow is run by a maintainer.

## Feature map

[features/README.md](features/README.md).
