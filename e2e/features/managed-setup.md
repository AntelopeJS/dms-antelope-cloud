# First-run setup of a managed project

A DMS that runs in an AntelopeJS Cloud development environment holds a token of it, and the project Cloud made for it has two environments: Development with the app and its MongoDB, and a protected, empty Production. The plan and the apply fill Production, and nothing of Development counts as Production's.

## Journeys

- `managed-empty-production`, "the owner fills the empty Production of a project Cloud made for a DMS, and nothing reads ready before Cloud holds it": the mock holds Development with its `app` (`dev.Dockerfile`, a volume at `/workspace`) and its MongoDB, and an empty Production; the backend runs with the managed token and the run's playground reads as the starter with this module's `ANTELOPE_CLOUD_*` variables; the plan lists Production's app, dashboard, MongoDB and variables, and no `ANTELOPE_CLOUD_*` and nothing of Development; applying creates two services and the database in Production and writes nothing to Development; First-run setup reads every step Done and `acme-shop is ready on AntelopeJS Cloud`; Resources shows Production's MongoDB running; Variables lists no `ANTELOPE_CLOUD_*` for Production, and Production holds the variables its app and dashboard start on.
- `managed-refused-volume`, "the owner applies the plan while Cloud refuses Production's volume at the workspace's ceiling, then applies again once one is free": the same project, with the mock refusing every volume with `cloud.errors.limits.volumes_per_workspace` (`POST /__mock/volumes/refuse`); applying reads `Applied, but not everything is in place`, names the workspace's volume ceiling, and the plan lists Production's app volume and `FILE_STORAGE_PATH` as missing, with no step reading ready; once the mock accepts volumes again, **Apply again** attaches the volume, Production's app holds `FILE_STORAGE_PATH` at `/data/files`, and First-run setup reads every step Done and ready.

## How to get to it (owner POV)

- The Overview's **Open first-run setup** opens the setup at Plan.

## Driving it

```bash
pnpm e2e --grep managed-empty-production
```

## Gotchas

- Apply retries, a half-applied Production and a refused call are driven by `src/test/integration/setup-managed-production.test.ts`, not by this journey.
- The journey rewrites the run playground's `antelope.config.ts` and puts it back once done, as `starter-in-production` does, and restarts the backend with the managed token and again without it.
