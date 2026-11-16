---
covers: []
docs:
  - README.md
specs:
  - antelope-cloud.spec.ts -g "browses the module"
---

# Smoke

The fixed journey every verdict runs: the module starts next to the DMS, the owner signs in, and the sidebar and the Connection page answer.

## Journeys

- `the owner browses the module and sees the cloud API status`: the sidebar lists the groups Release, Environments and AntelopeJS Cloud with their pages in order; Connection shows the mock API online, then unreachable once the mock fails its health check.

## How to get to it (owner POV)

- `pnpm services:up`, `pnpm dev`, `pnpm frontend:dev`, sign in, open **Modules → AntelopeJS Cloud**.

## Driving it

```bash
pnpm e2e antelope-cloud.spec.ts -g "browses the module"
```

## Gotchas

- The first page load compiles the module's pages on the dev server and may take 30 s.
