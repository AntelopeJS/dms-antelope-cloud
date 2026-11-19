---
covers:
  - src/connection/**
  - src/cloud-status.ts
  - src/pages/connection.ts
  - src/pages/project-guard.ts
  - src/web-url.ts
docs:
  - README.md
---

# Connection

The owner signs the DMS workspace in to AntelopeJS Cloud with a device code, chooses the cloud project the module publishes, and disconnects or signs out.

## Journeys

- `connect-choose-disconnect`, "the owner connects the workspace to AntelopeJS Cloud, chooses its project, then disconnects": not connected, then the code and its link, then the approval showing the workspace without a reload, then the project choice, Disconnect keeping the sign-in, a revoked sign-in refused with a way to sign in again, and Sign out.
- `refused-and-expired-codes`, "a code refused in AntelopeJS Cloud, then one that expires, each says why and offers a new code, and the next approved code connects": a code denied in the cloud shows "The sign-in was refused" without a reload, **Connect again** gives a new code, that code expiring shows "The code expired before it was approved", and the next code, approved, shows the workspace and its owner.

## How to get to it (owner POV)

- **Connection** in the sidebar, **Connect**, confirm the code at the link, **Choose project**.

## Driving it

```bash
pnpm e2e --grep "connect-choose-disconnect|refused-and-expired-codes"
```

A slowed code (`/__mock/slow-down`) and the races of a code decided twice are covered by `src/test/integration/connection-*.test.ts`, not by a journey.

## Gotchas

- The browser never receives the token: judge that no screenshot, request or console line carries it.
- `GET /__mock/requests` shows whether the backend asked the cloud anything before the owner approved.
