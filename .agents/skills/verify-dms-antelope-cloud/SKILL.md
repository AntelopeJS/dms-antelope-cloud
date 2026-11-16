---
name: verify-dms-antelope-cloud
description: "Drive the AntelopeJS Cloud DMS module (Connection, First-run setup, Unpublished changes and Versions, Environments, Overview, Resources, Variables, Deployments and Logs) the way the platform owner does, through the repository's Playwright e2e specs and a live run against the mock cloud API, and report a verdict with evidence. Use to prove a change to AntelopeJS/dms-antelope-cloud works before merge, or to verify a PR."
---

# Verify dms-antelope-cloud

The user of this module is the platform owner of a DMS: they open **Modules → AntelopeJS Cloud**, connect the workspace, set a project up, publish, and follow deployments. You drive those pages in a browser, through the e2e specs, and judge what they show. The specs are the journeys: one `e2e/*.spec.ts` file holds the journeys of one or two features, and a feature that has no spec has none yet (its file says so).

No run reaches a real AntelopeJS Cloud. The backend talks to the mock cloud API (`src/test/mock-cloud.ts`), which the e2e run starts itself. When a journey needs a cloud endpoint or state the mock lacks, add it to the mock and to its README table, then write the journey.

## Launch

From the repository root, on the Node version `.nvmrc` names, after `pnpm install`:

```bash
pnpm exec playwright install chromium    # once per machine
pnpm e2e                                 # every spec
pnpm e2e <spec>.spec.ts                  # one spec
pnpm e2e -g "<test title>"               # one test
```

`pnpm e2e` builds the module and the test servers, then Playwright starts the mock cloud API (4010), an in-memory MongoDB (27118), the playground backend (5010) and the dashboard (3001), and drives Chromium with one worker. Stop `pnpm dev` and `pnpm frontend:dev` first: the ports are fixed. Nothing outside the machine is called.

## Plan

```bash
git diff --name-only origin/main...HEAD
```

Match each changed file against the `covers:` globs of [features/](features/README.md). Run the specs of every feature a file matches, plus `smoke`. A changed file under `src/`, `frontend-vue/app/`, `frontend-vue/i18n/` or `playground/` that no feature covers fails the verdict: add the feature entry in the same PR. A change to a shared file (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig*.json`, `antelope-lock/**`, `playground/antelope.config.ts`, `src/test/mock-cloud*.ts`, `e2e/support.ts`, `e2e/session.ts`, `e2e/dashboard.ts`, `e2e/stack.ts`, `e2e/playwright.config.ts`) runs every feature.

## Live run

The specs drive the mock. A live run is the one thing they cannot do: start the module the way an owner does, and look at the pages.

```bash
pnpm build && pnpm build:test
node dist-test/test/mock-cloud-cli.js --port 4010 &           # the mock cloud API
pnpm services:up
ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev         # backend, port 5010
pnpm frontend:dev                                             # dashboard, port 3001
```

**Always set `ANTELOPE_CLOUD_API_URL`.** Without it the playground talks to the production AntelopeJS Cloud API, which no verification may call. Complete onboarding at the dashboard URL, open **Modules → AntelopeJS Cloud**, and open each page the diff touches. `POST /__mock/<control>` puts the mock in the state a page needs (the README lists the controls), and `GET /__mock/requests` shows what the backend asked it. Stop what you started: `kill` the mock and both servers, then `pnpm services:down`.

## Evidence

- `E2E_PROOF_DIR=<existing folder> pnpm e2e` saves a screenshot of each state a spec reaches. Read the screenshots of the pages you judge: a passing assertion proves only what it asserts.
- A failed test keeps its trace under `test-results/`; `pnpm exec playwright show-trace <trace.zip>` opens it. CI keeps `playwright-report/`.
- A live run has no evidence folder: record the pages you opened and what each showed in your reply.

## Findings

A journey that finds a product defect is not fixed in the journey's pull request. It asserts the behaviour the docs promise inside `test.fail(true, "<finding>")`, so the suite stays green while the defect stands and goes red once someone fixes it, which forces the marker out. The feature file lists it under **Findings**: where it shows, what the page does, what the docs say. A finding fails a verdict only when the diff touches its feature.

## Verdict rules

1. **Run every feature whose `covers:` globs the diff touches, plus `smoke`.** Run each spec whole: a spec that stopped at its first failure leaves tests not run, and a test not run counts as failed.
2. **An uncovered surface fails the verdict** (see Plan).
3. **Every test of a feature in the run must pass.** Findings pass as expected failures; a `test.fail` that starts passing fails the run and says the finding is fixed.
4. **Docs.** Read each `docs:` page of the touched features against what the specs and the live run showed. A README sentence the pages contradict fails the verdict.
5. **Backend and frontend suites.** `pnpm run checks`, `pnpm test:backend` and `pnpm frontend:verify` must pass; they cover what no browser reaches. CI runs them too.
6. **Result.** FAIL when a rule fails. NOT VERIFIED when a spec could not start (Chromium missing, a port taken, a server that did not boot): never PASS. PASS+NOTES when everything required ran and passed and the judgement lists something not driven or for the owner to look at. PASS otherwise.

Report the verdict, the specs and tests you ran, and what you saw, in your own reply, from a thread that did not write the change.

## Adding a journey

1. Put it in `e2e/<feature>.spec.ts` as one `test` with a `test.step` per state, and name the wrong implementation it fails on in the test title or in the feature file's journey list. A journey is worth keeping only when it fails on the code it guards: run it against that code (`git checkout <commit>~1 -- <file>`, then `git checkout HEAD -- <file>`) and keep the failing output.
2. Set the state through the mock's `/__mock/*` controls, not through the module's code. Drive the page through the dashboard.
3. List it in its feature file with the pull request it guards.
4. Check it with `pnpm exec playwright test -c e2e --list`, then run it.

## Gotchas

- The dashboard compiles on first load: `e2e/warm-up.ts` visits every page once before the specs, and startup may take minutes.
- Every spec signs the owner in itself and signs out of the cloud in `afterEach`; start a spec from `orderMock(request, "reset")` or `startSignedOut`.
- Publishing specs build a repository under the system temp folder (`E2E_PROJECT`) with a bare repository as origin. A spec that needs a GitHub remote uses `newGitHubRepository`, which maps `https://github.com/acme/acme-shop.git` to the bare repository, so every push stays local. The mock cannot see a push: deliver it with `POST /__mock/push`.
- Statuses of a deployment move only when a spec calls `POST /__mock/deployments/advance`.
- Never write a non-production cloud host in a spec: `pnpm leaks` fails on it. A spec that needs one uses a made-up host under `example.test`.

## Not driven

List these under `notVerified` in every verdict:

- a real AntelopeJS Cloud: the mock answers the routes the module calls, so a contract drift between the mock and the Cloud shows in no run;
- a module run that sets no `secretKey` beyond the backend tests (`src/test/unit/not-configured.test.ts`, `src/test/integration/navigation.test.ts`): the playground always sets one;
- a published npm package: the release workflow is run by a maintainer.

## Feature map

[features/README.md](features/README.md).
