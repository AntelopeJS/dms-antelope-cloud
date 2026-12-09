<a href="https://github.com/AntelopeJS/dms"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="DMS ANTELOPEJS CLOUD: part of AntelopeJS DMS, the open-source back office. A glowing button reads Star AntelopeJS DMS."></a>

<div align="center">

# `@antelopejs/dms-antelope-cloud`

<a href="https://www.npmjs.com/package/@antelopejs/dms-antelope-cloud"><img alt="npm" src="https://img.shields.io/npm/v/@antelopejs/dms-antelope-cloud?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="./LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@antelopejs/dms-antelope-cloud?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="https://discord.gg/g4pFt6eXqu"><img alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000" data-illustration></a> <a href="https://dms.antelopejs.com/docs/modules/antelope-cloud"><img alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000" data-illustration></a> <a href="https://github.com/AntelopeJS/dms"><img data-illustration alt="Star AntelopeJS DMS" src="https://img.shields.io/github/stars/AntelopeJS/dms?label=Star%20AntelopeJS%20DMS&style=for-the-badge&labelColor=000000&color=000000&logo=github"></a>

**Connect an [AntelopeJS DMS](https://github.com/AntelopeJS/dms) project to AntelopeJS Cloud and publish it.**

[Documentation](https://dms.antelopejs.com/docs/modules/antelope-cloud) · [All modules](https://github.com/AntelopeJS/dms#modules)

</div>

## What it does

- Signs a DMS workspace in to AntelopeJS Cloud with a device code, and keeps the token encrypted on the DMS backend.
- Puts a new project online with a first-run setup that creates the project, links its GitHub repository, and creates the API, the dashboard and the stages beside Production.
- Publishes the project's git repository as numbered versions, and follows each deployment until it serves or fails.
- Promotes a version from Preview to Staging to Production, and rolls an environment back to an earlier deployment.
- Shows each environment's databases, variables and live logs, and sets the variables AntelopeJS Cloud can decide.

## Install

Name the module in the `modules` of the project's `antelope.config.ts`:

```typescript fragment
modules: {
  "antelope-cloud": {
    source: {
      type: "package",
      package: "@antelopejs/dms-antelope-cloud",
      version: "~0.2.0",
    },
    config: { secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY },
  },
}
```

Use the version npm lists. [Installation](./docs/2.installation.md) also covers the git form.

## Quick start

The module runs only where `secretKey` is set. Set it on the machine you publish from, and never on a service AntelopeJS Cloud runs:

```bash
export ANTELOPE_CLOUD_SECRET_KEY="$(openssl rand -hex 32)"
```

Restart the backend, then the frontend, and open **AntelopeJS Cloud** under **Modules** (`/modules/antelope-cloud`). The first-run setup signs the workspace in, plans the project and applies the plan. Then publish the working copy from **Unpublished changes**, and promote it from **Environments**.

Keep the key. The module encrypts the stored AntelopeJS Cloud token with it, and a new key makes each workspace sign in again.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                                     | Supported | Tested with |
| ------------------------------------------- | --------- | ----------- |
| `@antelopejs/cloud-sdk`                     | `~0.1.9`  | `0.1.11`    |
| `@antelopejs/core`                          | `~1.25.0` | `1.25.3`    |
| `@antelopejs/interface-api`                 | `~0.3.6`  | `0.3.6`     |
| `@antelopejs/interface-core`                | `~0.5.3`  | `0.5.4`     |
| `@antelopejs/interface-database`            | `~0.4.6`  | `0.4.6`     |
| `@antelopejs/interface-database-decorators` | `~0.5.5`  | `0.5.5`     |
| `@antelopejs/interface-dms`                 | `~0.18.0` | `0.18.0`    |

<!-- antelopejs-docs-compat:end -->

The module also needs:

- A DMS backend in a release that implements the `@antelopejs/interface-dms` range above.
- The `@antelopejs/dms-frontend` renderer in the range of `engines["@antelopejs/dms-frontend"]` in `frontend-vue/package.json`. The `ajs dms` CLI refuses to build the module with a renderer outside that range.
- A git work tree with an `origin` remote on GitHub, which AntelopeJS Cloud builds from.

## Documentation

- [Introduction](./docs/1.introduction.md): what the module adds, where it runs and where it keeps the token
- [Installation](./docs/2.installation.md)
- [Configuration](./docs/3.configuration.md)
- Usage: [Overview](./docs/4.usage/1.overview.md), [Connection](./docs/4.usage/2.connection.md), [First-run setup](./docs/4.usage/3.first-run-setup.md), [Publishing](./docs/4.usage/4.publishing.md), [Environments](./docs/4.usage/5.environments.md), [Dashboard](./docs/4.usage/6.dashboard.md), [Resources](./docs/4.usage/7.resources.md), [Variables](./docs/4.usage/8.variables.md), [Deployments and logs](./docs/4.usage/9.deployments-and-logs.md)
- [Development environment](./docs/5.development-environment.md): the `managed` connection AntelopeJS Cloud gives a development environment
- [Extending](./docs/6.extending.md): the What's live widget on another page

The DMS site publishes the guide from [`docs/`](./docs).

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request. It covers the playground, the tests, the stubbed pages and the package release. Use the Node.js version that `.nvmrc` names, pnpm and Docker Compose:

```bash
pnpm install
pnpm services:up    # MongoDB and a local mail inbox
pnpm dev            # backend on http://localhost:5010
pnpm frontend:dev   # dashboard on http://localhost:3001, in a second terminal
pnpm run checks     # typecheck, lint, format, knip, frontend tests, size, suppressions, sync
pnpm test:backend   # backend tests on an in-memory MongoDB
```

No test calls a real AntelopeJS Cloud. [`src/test/README.md`](./src/test/README.md) describes the mock API the tests use. The repository is public, and [`pnpm leaks`](./scripts/README.md) fails on a non-production cloud host.

## Part of AntelopeJS DMS

This module installs into [AntelopeJS DMS](https://github.com/AntelopeJS/dms), the open-source back office. Every module adds its pages to the same dashboard, behind the same sign-in and roles.

<!-- antelopejs-dms-modules:start -->

| Module                                                                   | What it adds                                                                                                                              |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`dms-assistant`](https://github.com/AntelopeJS/dms-assistant)           | An assistant chat in the dashboard and its onboarding, on your own coding agent (Claude Code, Codex, Gemini CLI, Copilot CLI or OpenCode) |
| [`dms-database`](https://github.com/AntelopeJS/dms-database)             | Schemas, relation diagrams, a data browser and a query console                                                                            |
| [`dms-api`](https://github.com/AntelopeJS/dms-api)                       | API health, request logs, per-route statistics and a request tester                                                                       |
| [`dms-automation`](https://github.com/AntelopeJS/dms-automation)         | Node-graph automations on schedules, webhooks and DMS events, with a trace for every run                                                  |
| [`dms-mailing`](https://github.com/AntelopeJS/dms-mailing)               | E-mail templates in a block editor, versions, a send log and delivery metrics                                                             |
| [`dms-lang`](https://github.com/AntelopeJS/dms-lang)                     | Translation coverage, a translation matrix and a translation queue                                                                        |
| [`dms-media`](https://github.com/AntelopeJS/dms-media)                   | A media library with folders, per-folder permissions, image sizes and light editing                                                       |
| [`dms-saas`](https://github.com/AntelopeJS/dms-saas)                     | Self-service sign-up, plans that gate features, and Stripe billing                                                                        |
| [`dms-marketing`](https://github.com/AntelopeJS/dms-marketing)           | Traffic, conversion funnels with A/B splits and click heatmaps, without cookies                                                           |
| [`dms-antelope-cloud`](https://github.com/AntelopeJS/dms-antelope-cloud) | Publishes a project to Antelope Cloud                                                                                                     |
| [`dms-frontend`](https://github.com/AntelopeJS/dms-frontend)             | The `ajs dms` CLI, the Vue renderer and the SDK every frontend module builds on                                                           |

<!-- antelopejs-dms-modules:end -->

## License

[Apache-2.0](./LICENSE)
