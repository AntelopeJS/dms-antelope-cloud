---
covers:
  - src/overview/**
  - src/pages/overview.ts
docs:
  - README.md
specs:
  - environments-setup.spec.ts -g "Overview says"
---

# Overview

The Overview shows the workspace, the project, its region and repository, what each stage serves, a failed build beside the version that kept the traffic, and the git commands that add a GitHub remote.

## Journeys

- `the Overview says what runs where, a failed build, and a project with one environment`: a workspace not connected is asked to put the project online; a failed build of a Production that tracks no branch shows beside the version that kept the traffic; a project with one environment is told to add Staging.

## How to get to it (owner POV)

- **Overview** in the sidebar; it is where the owner lands after sign-in and after the setup.

## Driving it

```bash
pnpm e2e environments-setup.spec.ts -g "Overview says"
```
