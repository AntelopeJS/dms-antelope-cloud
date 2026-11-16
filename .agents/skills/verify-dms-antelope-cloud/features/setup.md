---
covers:
  - src/setup/**
  - src/pages/setup.ts
  - src/slug.ts
  - src/dashboard/**
docs:
  - README.md
specs:
  - environments-setup.spec.ts -g "first-run setup"
---

# First-run setup

Six steps put a project online: connect, project, repository, plan, apply, done. Nothing is created on the cloud before the plan is applied.

## Journeys

- `the owner puts a new project online through the first-run setup`: the Overview's call to action opens the setup at Connect; the code and its approval move to Project; a new project is planned and the mock has seen no `POST /api/cloud/projects/`; Staging is added to the plan; applying lands on the Overview with the project, and Environments lists Production and Staging.

## How to get to it (owner POV)

- A DMS with no project: **Start the first-run setup** on the Overview, Environments or Connection page.

## Driving it

```bash
pnpm e2e environments-setup.spec.ts -g "first-run setup"
```

## Gotchas

- Apply retries, a repository the GitHub installation does not grant, the app's port and address, and the dashboard service are driven by `src/test/integration/setup-*.test.ts`, not by a spec.
- The spec ends signed out of the cloud (`afterAll`); a later spec starts from `startSignedOut`.
