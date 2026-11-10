# Antelope Cloud for the AntelopeJS DMS

`@antelopejs/dms-antelope-cloud` is the DMS module that connects a DMS project to Antelope Cloud and publishes it. It adds an **Antelope Cloud** entry to the DMS sidebar, under `/modules/antelope-cloud`.

The sidebar has every page of the Publishing design, grouped as Release, Environments, Antelope Cloud, Onboarding and Shell. The Connection page is the only working page. There the owner signs the DMS workspace in to Antelope Cloud with a device code, chooses the cloud project it publishes, sees the GitHub repository it builds from, and disconnects the project or signs out. The page also shows the Antelope Cloud API the module talks to and whether that API answers its health check. Every other page shows an empty state that says what it will hold.

The sign-in runs on the DMS backend: the browser only shows the code to confirm and the link to confirm it at. The backend keeps one Antelope Cloud token per DMS workspace, encrypted with the `secretKey` option in the module's MongoDB collection, and never sends it to the browser.

Module pages are for the platform owner only, like every DMS module page.

## Layout

```text
src/
├── index.ts                 # lifecycle: parses the options, registers pages and the frontend
├── config.ts                # the apiUrl and secretKey options
├── cloud-status.ts          # the health probe and the rows the Connection page shows
├── connection/              # the stored sign-in, its encryption, the device-flow poller, the page's content
├── pages/navigation.ts      # the sidebar table: groups, pages, stub texts
├── pages/connection.ts      # the Connection page and its routes
└── test/                    # backend tests, the mock cloud API, the test harness
frontend-vue/                # the module's Vue frontend package: no component yet, the English texts of the refusals
playground/                  # the development project that runs the module
e2e/                         # Playwright tests and their configuration
scripts/check-leaks.mts      # the leak check
```

## Configure the module

The module reads two options from the project's `antelope.config.ts`.

| Option | Default | What it does |
| --- | --- | --- |
| `apiUrl` | `https://api.antelopejs.cloud` | Base URL of the Antelope Cloud API. The Connection page asks `GET <apiUrl>/api/cloud/health`, and the sign-in and project reads go there too. |
| `secretKey` | none, required | The secret the stored Antelope Cloud tokens are encrypted with, at least 32 characters. The module derives an AES-256-GCM key from it with HKDF-SHA256. Changing it makes the stored tokens unreadable: each workspace then signs in again. |

`apiUrl` must be an absolute `http` or `https` URL, and `secretKey` a string of at least 32 characters. The module refuses to start otherwise, and the error names the option.

```typescript fragment
modules: {
  "antelope-cloud": {
    source: { type: "local", path: "../dms-antelope-cloud" },
    config: {
      apiUrl: "https://api.antelopejs.cloud",
      secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY,
    },
  },
}
```

The playground sets `apiUrl` from the `ANTELOPE_CLOUD_API_URL` environment variable. When the variable is unset or empty, the playground talks to the production API. It sets `secretKey` from `ANTELOPE_CLOUD_SECRET_KEY`, and falls back to a development-only key when the variable is unset or empty.

## Run the playground

Use the Node.js version that `.nvmrc` names, pnpm and Docker Compose, which supplies MongoDB and a local mail inbox.

```bash
pnpm install
pnpm services:up
pnpm dev
```

In a second terminal, once the backend prints its API address, start the dashboard:

```bash
pnpm frontend:dev
```

Open the URL the dashboard prints, complete onboarding to create the owner, then open **Modules → Antelope Cloud**. The backend listens on port 5010 and the dashboard on port 3001.

To run the playground against the mock cloud API instead of the production API, build it with `pnpm build:test`, start it with `node dist-test/test/mock-cloud-cli.js --port 4010`, and start the backend with `ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev`.

## Test it

| Command | What it runs |
| --- | --- |
| `pnpm run checks` | Typecheck, lint, format, knip, `pnpm test`, size, suppression and sync checks |
| `pnpm test` | The Vitest suite of `frontend-vue/`, which passes with no test file until the first component lands |
| `pnpm test:backend` | Builds the module and `src/test/`, then `ajs module test` boots the module with the playground's providers on an in-memory MongoDB |
| `pnpm e2e` | Builds, then Playwright starts the mock cloud API, an in-memory MongoDB, the playground backend and the dashboard, and drives the dashboard in Chromium |
| `pnpm leaks` | The leak check |
| `pnpm leaks:test` | The `node:test` suite of the leak check |
| `pnpm build` | Compiles the published module to `dist/`, without the tests |
| `pnpm frontend:verify` | Builds and type-checks the frontend against the installed DMS |

Before the first `pnpm e2e`, install Chromium with `pnpm exec playwright install chromium`. The e2e run uses ports 4010, 27118, 5010 and 3001, so stop `pnpm dev` and `pnpm frontend:dev` before you run it. To keep screenshots of each state the test reaches, set `E2E_PROOF_DIR` to an existing folder, as in `E2E_PROOF_DIR=$HOME/antelope-cloud-proof pnpm e2e`.

No test calls a real Antelope Cloud. The backend tests and the e2e run talk to a mock API, `src/test/mock-cloud.ts`, which records the method and path of every request it receives. Unknown routes answer 404 with `{ "error": "not_found" }`. It answers these Cloud API routes:

| Route | What it does |
| --- | --- |
| `GET /api/cloud/health` | Answers the health answer the tests set, `{ "status": "ok", "revision": "mock-revision" }` at start |
| `POST /api/cloud/cli/device` | Issues a new device code with the user code `MOCK-CODE`, a 1 s polling interval and a 15 min expiry |
| `POST /api/cloud/cli/token` | Answers 400 `authorization_pending` until the device code is decided, then a token for the workspace `Acme` once, `access_denied` or `expired_token`. A code traded already, or unknown, answers 400 `invalid_grant` |
| `GET /api/cloud/projects/` | Lists the workspace's projects, `acme-shop` at start, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}` | Answers one project, or 404, to a token it issued, and answers 401 to any other |

The backend tests drive it in process. The e2e run starts it as its own process, `src/test/mock-cloud-cli.ts`, and drives it over HTTP:

| Route | What it does |
| --- | --- |
| `GET /__mock/requests` | Answers `{ "requests": ["GET /api/cloud/health"] }`, the requests received so far |
| `POST /__mock/health` | Sets the health answer to `{ "kind": "ok", "revision": "abc123" }` or to `{ "kind": "error", "status": 503 }` |
| `POST /__mock/device` | Decides the last device code: `{ "decision": "approve" }`, `"deny"` or `"expire"` |
| `POST /__mock/projects` | Sets the workspace's projects: `{ "projects": [...] }` |
| `POST /__mock/slow-down` | Answers the next token trades with 429 `slow_down`: `{ "times": 1 }` for one |
| `POST /__mock/revoke` | Answers 401 to every token issued so far |
| `POST /__mock/reset` | Forgets the requests, codes and tokens, and restores the default health answer, projects and answers |

The backend tests can also hold answers back in process, with `setLatency({ device, token })`: the device route's answer, and the answer that hands out a token, arrive that many milliseconds after the mock decided them.

## Keep non-production hosts out

The repository will become public. `pnpm leaks` fails when the working tree, the `pnpm pack` tarball, or any commit message or added line reachable from `HEAD` names one of these hosts:

- a host with `staging` in its name;
- a Kubernetes in-cluster service host: under the cluster-local domain, or a URL host ending in `.svc`;
- an `antelopejs.cloud` subdomain other than `api.antelopejs.cloud`.

A host is the host of a URL, or a dotted name without a scheme under `antelopejs.cloud`, `antelopejs.com`, `antelopejs.io` or the cluster domain. Any other dotted name without a scheme may be code or a file name (`environments.staging.app`, `vite.config.staging.ts`), so the check skips it: write a third-party host as a URL to have it checked. The bare `antelopejs.cloud` passes, and so does the word `staging` alone, as in `env/staging`. The check prints one line per finding, with the file, the line and the host, and prints nothing when it passes. `scripts/check-leaks.mts` and its test name forbidden hosts on purpose, so the scan skips those two files and no other.

### Known limits

- A third-party staging host written without a scheme passes (`staging.acme.dev`). Its URL form fails.
- A code property chain that ends with the cluster-local domain's two labels fails, because every name under that domain is a host to the check.
- A name whose last label is `svc` is checked only as a URL host. Without a scheme it may be code, such as a `svc` property.
- The scan skips its own script and test file entirely, so a real host added to either one passes.

## Build a stubbed page

`src/pages/navigation.ts` holds the sidebar as one table. An entry with a `stub` text is registered as an empty state. To build one of those pages:

1. Remove the `stub` field of its entry in `src/pages/navigation.ts`.
2. Add `src/pages/<id>.ts`, with a page class that extends `PageController("<id>", navigationEntry("<id>"))`.
3. Import the new file in `construct()` in `src/index.ts`.

`navigationEntry` accepts only the ids of entries without a `stub`, so the compiler rejects a page file for an entry that is still a stub. The entry keeps the page's label, icon, group and position.

## Publishing

The package is private (`"private": true`) and the repository has no release workflow, so nothing publishes it.

## License

[Apache-2.0](./LICENSE)
