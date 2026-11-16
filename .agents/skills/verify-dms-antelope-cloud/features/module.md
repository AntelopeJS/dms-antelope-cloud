---
covers:
  - src/index.ts
  - src/lifecycle.ts
  - src/configured.ts
  - src/config.ts
  - src/frontend-module.ts
  - src/pages/navigation.ts
  - src/pages/slugs.ts
  - src/pages/query.ts
  - playground/**
docs:
  - README.md
specs: []
---

# Module

The lifecycle: the module parses its options, and runs only where a `secretKey` is set. Without one it registers no page and no route, declares no table, gives the dashboard no frontend and prints one line.

## Journeys

None in `e2e/`: the playground always sets a `secretKey`. The backend tests (`src/test/unit/not-configured.test.ts`, `src/test/unit/config.test.ts`, `src/test/integration/navigation.test.ts`, `src/test/integration/pages-access.test.ts`) and the live run cover it.

## How to get to it (owner POV)

- `pnpm dev` with `ANTELOPE_CLOUD_SECRET_KEY` set, then unset or empty.

## Driving it

Start the live run from [SKILL.md](../SKILL.md) twice. With the key (the playground falls back to a development key): the sidebar has the AntelopeJS Cloud entry. With `ANTELOPE_CLOUD_SECRET_KEY=` empty and the playground's fallback removed, which needs a local edit of `playground/antelope.config.ts` you do not commit: no entry, `/dms/pages/modules/antelope-cloud/...` answers 404, and the backend logs the line on the `antelope-cloud` channel.

## Gotchas

- Keep `src/frontend-module.ts` free of runtime imports beyond Node built-ins and `configured.ts`: `ajs dms` loads it without the backend.
