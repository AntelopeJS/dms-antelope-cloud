# Smoke

The journey every pull request runs: the module starts next to the DMS, the owner signs in, and the sidebar and the Connection page answer.

## Journeys

- `smoke` (`@smoke`), "the owner browses the module and sees the cloud API status": the sidebar lists the groups Release, Environments and AntelopeJS Cloud with their pages in order; Connection shows the mock API online, then unreachable once the mock fails its health check; when the mock never answers, the page arrives without waiting for it and then says so.

## How to get to it (owner POV)

- `pnpm services:up`, `pnpm dev`, `pnpm frontend:dev`, sign in, open **Modules → AntelopeJS Cloud**.

## Driving it

```bash
pnpm e2e --grep @smoke
```

It runs with the other `@smoke` journeys, the set a pull request runs.
