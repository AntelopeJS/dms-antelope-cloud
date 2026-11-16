---
covers:
  - src/environments/**
  - src/pages/environments.ts
  - src/git/promotion.ts
  - src/dashboard/**
  - frontend-vue/app/components/DashboardEnvironments.vue
docs:
  - README.md
specs:
  - environments-setup.spec.ts -g "promotes Staging"
---

# Environments

The page lists the release pipeline first (Preview, Staging, Production) with what each serves, then the other environments. The owner promotes a version to the next stage, creates an environment and deletes one that is not protected.

## Journeys

- `the owner promotes Staging to Production by a push of env/production, and a plan with no room refuses a new environment`: the pipeline in order with each stage's deployment and commit; a promotion that moves `env/production` on origin and asks the cloud for no build; the open page showing Production serving Staging's version once the cloud deploys the push, without a reload; a plan with no room refusing a new environment and naming the plans that have it.

## How to get to it (owner POV)

- **Environments** in the sidebar, **Promote** on a stage, **Create environment**.

## Driving it

```bash
pnpm e2e environments-setup.spec.ts -g "promotes Staging"
```

## Gotchas

- Promotion refusals (another branch, a running publish, origin refusing the push) and the app's address are driven by `src/test/integration/environments-*.test.ts`, not by a spec.
- The spec delivers the push the way GitHub's webhook would, with `POST /__mock/push`.
