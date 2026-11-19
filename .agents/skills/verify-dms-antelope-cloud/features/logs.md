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
- `level-filter-and-search` (`@smoke`), "the owner narrows the lines to warnings and errors, then errors, then back to all, and searches them": **Warn+** hides the info line, **Error** keeps the error line, **All** brings the three back, and a search keeps the line that matches.
- `sleeping-environment`, "Logs says when the environment sleeps, still shows the lines it printed before, and says live once it wakes and prints": "production is sleeping" above the two earlier lines with no Live mark; once the service wakes and prints, the notice goes and Live shows, without a reload.
- `busy-log-reads`, "when every log stream of the workspace is taken, Logs says when it tries again, then shows the lines once AntelopeJS Cloud lets it read": a log read answered 429 shows "Every log stream of this workspace is taken" and when it tries again; after the 30 s the mock's `Retry-After` asks, the lines arrive and the notice goes.

## How to get to it (owner POV)

- **Logs** in the sidebar, or the Logs link of a deployment.

## Driving it

```bash
pnpm e2e --grep "follow-rollback-and-logs|level-filter-and-search|sleeping-environment|busy-log-reads"
```

## Gotchas

- The logs steps of `follow-rollback-and-logs` follow its deployment steps in one journey: a failure above them leaves them unjudged. The other journeys drive Logs on their own.
- `busy-log-reads` waits out the 30 s `Retry-After` of the mock, so it is not a `@smoke` journey.
