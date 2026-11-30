# Module

The lifecycle: the module parses its options, and runs only where a `secretKey` is set. Without one it registers no page and no route, declares no table, gives the dashboard no frontend and prints one line.

## Journeys

None: `e2e/journeys/module.mjs` exports an empty list. The run's playground always sets a `secretKey`, so every journey, `smoke` first, drives the module with one. The backend tests cover the module with and without one:

| Check | Backend test |
| --- | --- |
| With the key, the sidebar has the AntelopeJS Cloud entry and its pages | `src/test/integration/navigation.test.ts` |
| Without one (no option, `undefined`, or an empty variable), the module loads no page and no table, so its routes answer 404, gives the dashboard no frontend, and logs one line on the `antelope-cloud` channel | `src/test/unit/not-configured.test.ts` |
| A key under 32 characters, or an `apiUrl` that is not one, stops the start and names the option | `src/test/unit/config.test.ts` |
| Every page route refuses an anonymous caller and a member | `src/test/integration/pages-access.test.ts` |
| The mock cloud `pnpm e2e` starts listens on the port it is given, records the backend's requests, takes its controls over HTTP, and stops on SIGTERM | `src/test/unit/mock-cloud-cli.test.ts` |

## How to get to it (owner POV)

- `pnpm dev` with `ANTELOPE_CLOUD_SECRET_KEY` set, then unset or empty.

## Driving it

Run `pnpm services:up`, `pnpm dev` and `pnpm frontend:dev` against the mock cloud API, as the "Run the playground" section of CONTRIBUTING.md describes, twice. With the key (the playground falls back to a development key): the sidebar has the AntelopeJS Cloud entry. With `ANTELOPE_CLOUD_SECRET_KEY=` empty and the playground's fallback removed, which needs a local edit of `playground/antelope.config.ts` you do not commit: no entry, `/dms/pages/modules/antelope-cloud/...` answers 404, and the backend logs the line on the `antelope-cloud` channel.

## Gotchas

- Keep `src/frontend-module.ts` free of runtime imports beyond Node built-ins and `configured.ts`: `ajs dms` loads it without the backend.
