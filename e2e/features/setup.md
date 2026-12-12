# First-run setup

Six steps put a project online: connect, project, repository, plan, apply, done. Nothing is created on the cloud before the plan is applied.

## Journeys

- `first-run-setup`, "the owner puts a new project online through the first-run setup": the Overview's call to action opens the setup at Connect; the code and its approval move to Project; a new project is planned and the mock has seen no `POST /api/cloud/projects/`; Staging is added to the plan; applying lands on the Overview with the project, and Environments lists Production and Staging.
- `starter-in-production`, "the owner puts the DMS starter in production, and its API and dashboard lack nothing to start": the run's playground reads as AntelopeJS/template-dms's `antelope.config.ts` for the journey; the plan lists the app's address, the dashboard and **Storage** `Volume at /data/files`; applying attaches that volume to Production's app; the apply has already created Production's MongoDB, so Resources shows it **Running** with no plan to review, and the app's `MONGODB_URL` follows it; Variables lists nothing missing on production, since the apply set the shared `DMS_HTML_RENDER_SECRET`, `AUTH_JWT_SECRET` and `FILE_STORAGE_PATH: /data/files`; then the app holds every `envOverrides` key and the setup token, and the dashboard every variable it reads.

## How to get to it (owner POV)

- A DMS with no project: **Start the first-run setup** on the Overview, Environments or Connection page.

## Driving it

```bash
pnpm e2e --grep first-run-setup
pnpm e2e --grep starter-in-production
```

## Gotchas

- Apply retries, a repository the GitHub installation does not grant, the app's port and address, the dashboard service, and a volume the plan holds no room for are driven by `src/test/integration/setup-*.test.ts`, not by a journey.
- `starter-in-production` rewrites the run playground's `antelope.config.ts` and puts it back once done: the backend loads no module from it, only the module's reads of the project's config see the starter.
