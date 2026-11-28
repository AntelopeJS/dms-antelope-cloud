# Connection

The owner signs the DMS workspace in to AntelopeJS Cloud with a device code, chooses the cloud project the module publishes, and disconnects or signs out. In a Cloud development environment the module is connected from its first start instead, to the one project its token reaches.

## Journeys

- `connect-choose-disconnect`, "the owner connects the workspace to AntelopeJS Cloud, chooses its project, then disconnects": not connected, then the code and its link, then the approval showing the workspace without a reload, then the project choice, Disconnect keeping the sign-in, a revoked sign-in refused with a way to sign in again, and Sign out.
- `refused-and-expired-codes`, "a code refused in AntelopeJS Cloud, then one that expires, each says why and offers a new code, and the next approved code connects": a code denied in the cloud shows "The sign-in was refused" without a reload, **Connect again** gives a new code, that code expiring shows "The code expired before it was approved", and the next code, approved, shows the workspace and its owner.

- `managed-development-environment`, "a DMS in an AntelopeJS Cloud development environment is connected from its first start, and its first-run setup opens at Plan": the backend starts again with `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID` set, then Connection says "Managed by AntelopeJS Cloud" with the project and none of Connect, Choose project, Disconnect or Sign out; the Overview offers **Open first-run setup**, which opens at Plan with the project and the origin repository done, and the mock has seen no request the project token is refused on; applying lands on the Overview, which offers the setup no more. The backend starts again without them once the journey ends.

## How to get to it (owner POV)

- **Connection** in the sidebar, **Connect**, confirm the code at the link, **Choose project**.
- A development environment of AntelopeJS Cloud sets `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID`: Connection reads connected from the first start, and the Overview offers **Open first-run setup** until the plan is applied.

## Driving it

```bash
pnpm e2e --grep "connect-choose-disconnect|refused-and-expired-codes|managed-development-environment"
```

A slowed code (`/__mock/slow-down`) and the races of a code decided twice are covered by `src/test/integration/connection-*.test.ts`, not by a journey.

## Gotchas

- The browser never receives the token: judge that no screenshot, request or console line carries it.
- `managed-development-environment` sets the two variables on the worker, starts the backend again, and restores both in a `finally` before the next journey starts.
- `GET /__mock/requests` shows whether the backend asked the cloud anything before the owner approved.
