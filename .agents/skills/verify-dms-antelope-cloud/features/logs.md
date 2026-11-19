---
covers:
  - src/logs/**
  - src/pages/logs.ts
  - frontend-vue/app/components/LogViewer.vue
  - frontend-vue/app/components/LogLine.vue
  - frontend-vue/app/utils/log-line.ts
  - frontend-vue/app/utils/log-stream.ts
docs:
  - README.md
---

# Logs

What a service of an environment prints, streamed live through the module's own relay, with a search and a level filter. The page says when the environment sleeps and when the stream dropped and is resuming.

## Journeys

- `follow-rollback-and-logs` of [deployments](deployments.md), from the step "Logs streams the lines production prints": the first lines, a new line arriving, "Reconnecting…" after a dropped stream with a missed line replayed once, and a search no line matches with **Clear filters** bringing the lines back.

## How to get to it (owner POV)

- **Logs** in the sidebar, or the Logs link of a deployment.

## Driving it

```bash
pnpm e2e --grep follow-rollback-and-logs
```

## Gotchas

- The logs steps of `follow-rollback-and-logs` follow its deployment steps in one journey: a failure above them leaves them unjudged.
