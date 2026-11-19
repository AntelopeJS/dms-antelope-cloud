---
covers:
  - src/resources/**
  - src/pages/resources.ts
docs:
  - README.md
---

# Resources

The owner sees what AntelopeJS Cloud runs for each environment, derived from the modules in the running project's `antelope.config.ts`, reviews the plan with its cost and refusals, and applies it with the stored token.

## Journeys

- `plan-apply-free-refusal`, "the owner reviews the plan of an environment, applies it, and sees the Free plan refuse it": the environments to choose from; a planned Redis and a PostgreSQL the cloud cannot provide; the plan dialog; the applied database running; the Free plan's refusal with nothing to apply.

## How to get to it (owner POV)

- **Resources** in the sidebar, an environment, **Review plan**, **Create on <environment>**.

## Driving it

```bash
pnpm e2e --grep plan-apply-free-refusal
```

## Gotchas

- The playground's modules need a Redis; the journey gives the mock a catalog with `POST /__mock/catalog`. The mock keeps the databases it created out of the environment's services count; see `ResourceTarget.services` in `src/test/mock-cloud-resources.ts`.
- Connecting the app to its databases is driven by `src/test/integration/resources-connect.test.ts`, not by a journey.
