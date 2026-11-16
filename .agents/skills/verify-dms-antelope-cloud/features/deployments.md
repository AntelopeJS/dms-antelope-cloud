---
covers:
  - src/deployments/**
  - src/pages/deployments.ts
  - src/pages/deployment.ts
  - frontend-vue/app/components/BuildLog.vue
  - frontend-vue/app/utils/build-log.ts
docs:
  - README.md
specs:
  - deployments.spec.ts
  - publish-cloud.spec.ts -g "Deployments opens"
  - rollback-with-database.spec.ts
---

# Deployments

Every deployment AntelopeJS Cloud ran for the project, newest first, with In progress, Failed and Rollbacks tabs. Opening one shows its route from Queued to Live, where a failed one stopped and why, what its environment still serves, and the offer to roll the environment back to it.

## Journeys

- `the owner follows a deployment live, rolls production back and reads its logs` (`deployments.spec.ts`), up to its logs: the list with Building, Failed, Live and Superseded rows; a deployment going Building, Checking and Live without a reload; production going back to #2 and the new Rollback deployment.
- `Deployments opens with what each environment serves` (`publish-cloud.spec.ts`): the What's live widget.
- `the owner rolls production back when it runs a database, and reads why a built image was not deployed` (`rollback-with-database.spec.ts`, guards pull requests 19 and 21): production runs the app and a database created from Resources; two deployments go live; an image with no port ends with the `missing_port` reason on its Deployment page; rolling back to the superseded deployment answers 200 and moves only the app service. It fails on the code before pull request 19, which asked the database for a revision no deployment ever ships and refused the rollback, and before pull request 21, which showed "Failed at the health check" for a service without a port.

## How to get to it (owner POV)

- **Deployments** in the sidebar, a row, **Roll back**.

## Driving it

```bash
pnpm e2e deployments.spec.ts rollback-with-database.spec.ts
pnpm e2e publish-cloud.spec.ts -g "Deployments opens"
```

## Gotchas

- A deployment's status moves only on `POST /__mock/deployments/advance`; a pushed commit starts with `POST /__mock/deployments/commit`. `failureKey` there ends a deployment for a reason of the cloud's own, as the cloud's `cloud.errors.builds.*` keys do.
- The project deployments route is missing on today's cloud, and the list composes itself from each environment's deployments then; `POST /__mock/deployments/project-route` with `{ "available": false }` and `src/test/integration/deployments.test.ts` drive that.
