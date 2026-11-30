<a href="https://github.com/AntelopeJS/dms"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="DMS ANTELOPEJS CLOUD: part of AntelopeJS DMS, the open-source back office. A glowing button reads Star AntelopeJS DMS."></a>

<div align="center">

# `@antelopejs/dms-antelope-cloud`

<a href="https://www.npmjs.com/package/@antelopejs/dms-antelope-cloud"><img alt="npm" src="https://img.shields.io/npm/v/@antelopejs/dms-antelope-cloud?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="./LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@antelopejs/dms-antelope-cloud?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="https://discord.gg/g4pFt6eXqu"><img alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000" data-illustration></a> <a href="https://github.com/AntelopeJS/dms"><img data-illustration alt="Star AntelopeJS DMS" src="https://img.shields.io/github/stars/AntelopeJS/dms?label=Star%20AntelopeJS%20DMS&style=for-the-badge&labelColor=000000&color=000000&logo=github"></a>

**Connect an [AntelopeJS DMS](https://github.com/AntelopeJS/dms) project to AntelopeJS Cloud and publish it.**

[All modules](https://github.com/AntelopeJS/dms#modules)

</div>

`@antelopejs/dms-antelope-cloud` is the DMS module that connects a DMS project to AntelopeJS Cloud and publishes it. It adds an **AntelopeJS Cloud** entry to the DMS sidebar, under `/modules/antelope-cloud`.

The sidebar has the pages of the Publishing design, grouped as Release, Environments and AntelopeJS Cloud. These pages work:

- **Unpublished changes, Versions and each version's page.** They publish the project's git repository and list its versions, as [Publishing](#publishing) describes.
- **Connection.** The owner signs the DMS workspace in to AntelopeJS Cloud with a device code, chooses the cloud project it publishes, sees the GitHub repository it builds from, and disconnects the project or signs out. In an AntelopeJS Cloud development environment the connection is given by the `managed` option instead, and the page only shows it. The page also shows the AntelopeJS Cloud API the module talks to and whether that API answers its health check.
- **First-run setup.** Six steps put the project online: connect, project, repository, plan, apply, done. The sidebar does not list it: while this DMS has no project, the Overview, Environments and Connection pages lead to it, and once the plan is applied the owner lands on the Overview. The owner plans a new project, named after the repository's folder and placed in a region AntelopeJS Cloud offers, or links one the workspace has, then picks the stages to add beside Production. Nothing is created on AntelopeJS Cloud before the plan is applied. When AntelopeJS Cloud refuses the apply because it cannot see the repository, the page keeps a notice that says how to give it access, until the project is planned again or an apply gets past the repository. Applying it creates the project, whose Production builds `env/production` of the GitHub repository of the `origin` remote, links the project to that repository and creates each chosen stage with the services of Production. Each part reads what exists first, so applying again after a failure creates only what is missing. Applies take their turn one after the other in the server: a second click waits for the first, then finds what it created, so no service, database or secret is made twice. The apply never takes over a project the plan did not create. After an answer AntelopeJS Cloud lost, or under a name another run of the plan asked for without a refusal, it publishes the project with the planned name only when that project is in the planned region and builds from this repository, and refuses any other. Once AntelopeJS Cloud refused every run that asked for it, or once the connection publishes a project or stops publishing one, the plan no longer counts that project as its own, so a project someone else then creates under the name is refused too. A run whose creation is refused for its name while another run of the plan published that very project publishes it too. A project the plan creates also gets its address: the app of Production, then of each stage, listens on the port of the first `http` server `antelope.config.ts` gives `@antelopejs/api`, and is opened to the internet. An environment that has an address is left as it is, and so is every environment of a project the plan links. When the file names no such port, or one outside 1024 to 65535, the plan says so, applies everything else and opens nothing.
- **Environments.** Each environment is a branch AntelopeJS Cloud builds and serves. The page lists the release pipeline first, Preview, Staging then Production, with what each one serves and a build that failed while the previous version kept the traffic, then the other environments. The owner promotes the version a stage serves to the next stage, as [The release pipeline](#the-release-pipeline) describes, creates an environment and deletes one that is not protected. An environment without an address offers **Give it an address**, which sets that same port on its one app service and opens it to the internet after a dialog says so; an environment that runs several app services is left to AntelopeJS Cloud. The dashboard of the project is not an app service: the page shows its address in a column of its own, and an environment that runs none offers **Add the dashboard** when the repository has a `frontend.Dockerfile`, as [The dashboard](#the-dashboard) describes.
- **Overview.** It shows the workspace, the project, its region and the repository it builds from, what each stage of the pipeline serves, and the git commands that add a GitHub remote when the repository the module publishes has none. A project with one environment gets a hint to add Staging.
- **Resources.** The owner sees what AntelopeJS Cloud runs for each environment of the chosen project, derived from the modules in the running project's `antelope.config.ts`: the databases that run, the ones the plan creates, and the needs Cloud cannot provide, each with the figures the Cloud API gives. A banner tells how many dependencies are not running yet, and **Review plan** opens the plan as Cloud computes it, with its cost, its limits and every refusal. The plan can be applied only when Cloud accepts it, and the backend applies it with the stored token. The page also answers, for an environment name, what the next version would add there, as a banner the publish form can show. Applying the plan also connects the app to its databases: each app service of the environment, which leaves out its databases and the dashboard, gets the variable the project's `envOverrides` feed the module's `config.url` from, following the connection variable the database publishes, so its value never reaches this server. A service that holds a variable of that name keeps it. A database the app is not connected to shows a banner with a **Connect** action, and a database no `envOverrides` entry reaches shows the line to add.
- **Variables.** The owner lists and edits the variables of each environment, and has AntelopeJS Cloud set the ones it can decide, as [The variables](#the-variables) describes.
- **Deployments.** Every deployment AntelopeJS Cloud ran for the project, newest first: its environment, status, trigger, start and duration, with In progress, Failed and Rollbacks tabs. A deployment that still runs updates on screen without a reload. Opening one shows its route from Queued to Live, where a failed one stopped and what its environment still serves, and offers to roll the environment back to it. A deployment whose build failed links that build's log: followed, the link shows the end of the log on the same page, read from AntelopeJS Cloud at that moment, 300 lines at most. The page opens with the [What's live widget](#whats-live-widget).
- **Logs.** What a service of an environment prints, streamed live, with a search and a level filter. The page says when the environment sleeps, and when the stream dropped and is resuming; it replays the lines it missed.

The sign-in runs on the DMS backend: the browser only shows the code to confirm and the link to confirm it at. The backend keeps one AntelopeJS Cloud token per DMS workspace, encrypted with the `secretKey` option in the module's MongoDB collection, and never sends it to the browser.

Every call to AntelopeJS Cloud runs on the DMS backend with that token, the log stream included: the browser reads the Logs page's own stream route, which relays the Cloud's. The Deployments list reads the Cloud's project deployments route; while the Cloud answers it with 404, the list is composed from each environment's serving and target deployments and its services' histories, and a deployment only those histories name shows `—` for its number.

Module pages are for the platform owner only, like every DMS module page.

## The release pipeline

An environment named `preview`, `staging` or `production` is a stage of the release pipeline, in that order. Pull-request previews take no part in it. A promotion puts the commit an environment serves on the next stage the project has, and git carries it, as it carries a publish:

- The next stage tracks its own `env/<name>` branch, and no other environment tracks it. From the repository at `repositoryPath`, the module pushes the commit to that branch alone, as `<commit>:refs/heads/env/<name>` with `--force-with-lease` against the commit origin held when the promotion read it. The local `env/<name>` branch stays where it is, checked out or not. The push makes AntelopeJS Cloud deploy the commit, and the module asks it nothing more, so the commit is built once.
- Origin's `env/<name>` holds the commit already, as after a promotion whose build failed or whose answer was lost. A push would start no build, so the module reads the next stage again. It refuses when the stage serves the commit already, answers with the deployment of the commit when one is queued, building, checking or switching, and otherwise asks AntelopeJS Cloud to deploy the commit with `environments.promote`. When AntelopeJS Cloud has not yet listed the deployment of the push, as on a second click right after the first, the commit is built twice, and the newer deployment supersedes the older.
- The next stage tracks no branch, as an environment the CLI deploys or a Production created without a repository. The module asks AntelopeJS Cloud to deploy the commit with `environments.promote`, and writes nothing in git.
- The next stage tracks another branch: one that is not an `env/*` branch, the `env/` branch of another environment, or a branch another environment tracks too, which the push would deploy as well. The module refuses the promotion.

The version the next stage serves keeps the traffic until the new one passes its health check. The route answers 202 once the push or the request is done. The module then reads the next stage every 5 seconds, for at most 10 minutes, until it serves the commit or its build fails, and the open Environments and Overview pages show the deployment build, then serve or fail, without a reload. A restart of the server stops following, and a reload still shows where the deployment stands.

The module also refuses a promotion from the last stage, from an environment outside the pipeline, and from one that serves nothing or a version without a commit, such as a CLI upload. Before a push, it refuses while a publish runs, when `repositoryPath` is not the root of a work tree or has no origin that answers, and when the repository lacks the commit, which a fetch of origin brings. When origin refuses the push, because the branch moved since the module read it or because the server may not push there, the promotion stops and AntelopeJS Cloud is asked nothing.

Promotions that push take their turn one after the other in the server, so a second click waits for the first, then finds origin holding the commit and answers 202. A publish refuses to begin while a promotion runs or waits for its turn, and a promotion refuses while a publish runs, so no `env/*` branch moves under a running publish.

AntelopeJS Cloud refuses an environment past the plan's allowance. The module says so in the words of `environment_limit`, and guesses no plan on its own.

## The dashboard

A DMS is two services on AntelopeJS Cloud: the API, built by the AntelopeJS recipe, and the dashboard, built by the `frontend.Dockerfile` at the root of the repository, as the DMS starter ships it. The module puts both online from the one repository.

- **Where it comes from.** The project has a dashboard when the work tree the module publishes has `frontend.Dockerfile` at its root. Its port is the first port of the last `EXPOSE` of that file, 3000 when it states none. A port outside 1024 to 65535 is one AntelopeJS Cloud runs no service on: the plan says so and creates no dashboard.
- **First-run setup.** For a project the plan creates, the plan lists a **Dashboard** line, and the apply creates the service `dashboard` in Production once the app has its address and before the stages, so that each stage AntelopeJS Cloud creates with the services of Production gets its own. The service builds the same repository with `frontend.Dockerfile`, listens on its port and is open to the internet on an address of its own. A project the plan links keeps the services it has.
- **A project set up before.** On the Environments page, an environment that runs no dashboard offers **Add the dashboard**, which does the same for that environment after a dialog says so.
- **Running it again.** An environment that runs a dashboard keeps it: one without an address gets its port and its address, one with an address is left as it is.
- **Which service is which.** The one service that `frontend.Dockerfile` builds is the dashboard, even when it is the only service that is not a database: the environment then runs no app. Otherwise one service that is not a database is the app. Of several, the dashboard is the one whose settings on AntelopeJS Cloud name a Dockerfile; when AntelopeJS Cloud does not say what builds a service, the one named `dashboard`. Everything the module says of "the app", its port, its address and the database connections, means the API service.
- **What it needs.** An AntelopeJS Cloud that knows the Dockerfile of a repository service, and the `@antelopejs/cloud-sdk` release that creates such a service.

## The variables

The Variables page lists, for each environment of the project, the variables its services hold and the ones they lack.

- **What is listed.** A variable a resource wires, one the owner set, plain or secret, and a missing one. A secret is write-only: AntelopeJS Cloud never sends its value back, and no answer of the page carries one.
- **What is missing.** In an environment without a dashboard, an `envOverrides` key of the running project's `antelope.config.ts` that no service holds. In an environment that runs a dashboard, it is told per service: an `envOverrides` key the app lacks, whatever the dashboard holds, and each variable a dashboard cannot start without that the dashboard lacks: `DMS_API_BASE_URL`, `DMS_CLIENT_BASE_URL`, `DMS_SESSION_SECRET` and `DMS_BOOTSTRAP_SECRET`. The row names the service, and **Set value** sets it there.
- **What AntelopeJS Cloud can decide.** The banner offers one action per environment, **Set N values on** the environment, for an environment that runs one app service. A dialog lists first each variable it sets, on which service, and each missing one it leaves, with the reason. It decides from the config path an `envOverrides` key feeds, by the npm package of the module:
  - the app's address for `publicBaseUrl` of `@antelopejs/api`, and for the dashboard's `DMS_API_BASE_URL`;
  - the dashboard's address for `clientBaseUrl` of `@antelopejs/dms`, and for the dashboard's `DMS_CLIENT_BASE_URL`;
  - `X-Client-IP`, the header AntelopeJS Cloud's gateway overwrites with the client's address, for `auth.clientIpHeader` of `@antelopejs/dms`, and for the dashboard's `DMS_CLIENT_IP_HEADER`;
  - a generated secret for the signing secrets the project owns: `auth.jwtSecret` and `htmlRender.serviceSecret` of `@antelopejs/dms`, `secret` of `@antelopejs/auth-jwt`, and the dashboard's `DMS_SESSION_SECRET`;
  - one generated secret, the same on both, for `frontend.bootstrapSecret` of `@antelopejs/dms` on the app and `DMS_BOOTSTRAP_SECRET` on the dashboard;
  - `DMS_SETUP_TOKEN` on the app of a project that loads `@antelopejs/dms`: the token the first owner of the deployed instance registers with.
- **What it leaves.** Everything else: an SMTP password, a storage path, a database name, an API key of another service, whatever its name. A database's connection string is left to the Resources page. An address is left while the service it names has none. The shared secret is generated for the app and the dashboard together or not at all, since nobody can read a secret back: when one of them holds it, when the dashboard does not run yet, or when no `envOverrides` entry hands it to the app, it stays with the owner.
- **What it never does.** It replaces no value a service holds: the plan is computed again when the action runs, from what the services hold then. It sets nothing for the module itself: the deployed instance does not run this module, so no service gets `ANTELOPE_CLOUD_SECRET_KEY`.
- **The secrets.** Each is 32 random bytes from `crypto.randomBytes`, in hex, generated on the DMS backend when the action runs and sent to AntelopeJS Cloud as a secret variable. The module does not log it, store it, nor answer it, with one exception: the answer of the action that generated the setup token carries it, once, and the page copies it to the clipboard. No later answer has it; an owner who lost it removes `DMS_SETUP_TOKEN` and runs the action again. When AntelopeJS Cloud refuses the shared secret on one of the two services, the action takes it back from the other.

## Layout

```text
src/
├── index.ts                 # lifecycle: parses the options, and loads the rest only when a secretKey is set
├── lifecycle.ts             # the configured module: registers pages, the table and the frontend
├── configured.ts            # whether the project set a secretKey, and what the module prints when it did not
├── config.ts                # the apiUrl, secretKey and repositoryPath options
├── cloud-status.ts          # the health probe and the rows the Connection page shows
├── connection/              # the stored sign-in, its encryption, the device-flow poller, the refusals, the page's content
├── environments/            # the release pipeline, promotion, creation and deletion, the app's address, what each service is, the Environments page's content
├── dashboard/               # the dashboard service: its Dockerfile, its creation, its address, the repair action
├── variables/               # the Variables rows, the project config read, the values AntelopeJS Cloud can decide, the page's content, dialogs and writes
├── git/                     # the repository: changes, versions, environments and the publish
├── overview/                # the Overview page's content
├── setup/                   # the stored plan, the six steps, the apply and its rollout, the First-run setup page's content
├── deployments/             # the deployment lifecycle table, the Cloud reads, the follower, rollback, the blocks' content
├── logs/relay.ts            # the Logs page's stream: one Cloud log stream relayed as server-sent events
├── pages/navigation.ts      # the sidebar table: groups, pages, stub texts
├── pages/slugs.ts           # the URL slugs of the module's pages
├── pages/*.ts               # one file per built page: its blocks and its routes
├── resources/               # the project's modules, the one read of an environment, the plan, the apply, the database connections, the page's content
└── test/                    # backend tests, the mock cloud API, the test harness
frontend-vue/                # the module's Vue frontend package: the Publishing components, the navbar chip, the log viewer, the English texts
playground/                  # the development project that runs the module
e2e/                         # the e2e suite: its config, one feature file and one journeys module per feature, and the e2e kit's Playwright config
scripts/check-leaks.mts      # the leak check
scripts/check-product-name.mts # the product-name check
```

## Install

A project names the module in the `modules` of its `antelope.config.ts`. From the npm registry, once a version is published as [Package release](#package-release) describes:

```typescript fragment
modules: {
  "antelope-cloud": {
    source: {
      type: "package",
      package: "@antelopejs/dms-antelope-cloud",
      version: "^0.1.0",
    },
    config: { secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY },
  },
}
```

Use the version npm lists. This is the form a project that AntelopeJS Cloud builds needs: its build installs the module like any other package, and the deployed instance, which has no `secretKey`, leaves it out, as [Where the module runs](#where-the-module-runs) describes.

From this repository:

```typescript fragment
modules: {
  "antelope-cloud": {
    source: {
      type: "git",
      remote: "https://github.com/AntelopeJS/dms-antelope-cloud.git",
      branch: "main",
      installCommand: ["pnpm install --frozen-lockfile", "pnpm build"],
    },
    config: { secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY },
  },
}
```

The git form needs read access to this repository and git credentials on every machine that installs the project, and it builds the module at each install. A build on AntelopeJS Cloud has no credentials for the repository, so a project that uses the git form cannot build there.

## Configure the module

The module reads five options from the project's `antelope.config.ts`. [Publishing](#publishing) describes what `repositoryPath` is used for.

| Option | Default | What it does |
| --- | --- | --- |
| `apiUrl` | `https://api.antelopejs.cloud` | Base URL of the AntelopeJS Cloud API. The Connection page asks `GET <apiUrl>/api/cloud/health`, and the sign-in and project reads go there too. |
| `secretKey` | none | The secret the stored AntelopeJS Cloud tokens are encrypted with, at least 32 characters. The module derives an AES-256-GCM key from it with HKDF-SHA256. Changing it makes the stored tokens unreadable: each workspace then signs in again. Without it the module does not run, as [Where the module runs](#where-the-module-runs) describes. |
| `repositoryPath` | the folder the process runs in | Root of the project's git work tree. Publishing commits, tags and pushes it, a promotion pushes commits from it to origin's `env/<name>` branches, and the Overview, First-run setup and Connection pages show its origin and branch. A relative path resolves against the folder the process runs in. |
| `promotionFollow` | `{ intervalMs: 5000, limitMs: 600000 }` | How often and for how long, in milliseconds, the module reads an environment after a promotion to it, so that open pages show its deployment. |
| `managed` | none | `{ token, projectId }`: what an AntelopeJS Cloud development environment gives this instance, as [Where the module runs](#where-the-module-runs) describes. Both set, the module is connected to that project from its first start. Both left out or empty, as unset variables read, the owner signs in with a device code. |

`apiUrl` must be an absolute `http` or `https` URL, a `secretKey` that is set a string of at least 32 characters, the `promotionFollow` values positive whole numbers, and `managed` either both its `token` and its `projectId` or neither. The module refuses to start otherwise, and the error names the option.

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

### Where the module runs

The module runs where the project is published from: a developer's checkout, or the one server that holds the project's git work tree. It does not belong on an instance AntelopeJS Cloud deployed. That instance has no git work tree, so there is nothing for it to publish. And the module stores an AntelopeJS Cloud token that can deploy the project, change its variables and read its logs: on the public instance, that token would let whoever takes over the instance redeploy it.

So the `secretKey` decides. Set it where you publish from, and leave it unset on the deployed services: do not add `ANTELOPE_CLOUD_SECRET_KEY` to the variables of a service on AntelopeJS Cloud. With no `secretKey`, or an empty one as an unset variable reads, the module stays out of the instance:

- it registers no page and no route, so the sidebar has no AntelopeJS Cloud entry and `/dms/pages/modules/antelope-cloud/...` answers 404;
- it declares no table and stores nothing;
- it gives the dashboard no frontend: `ajs dms dev`, `build` and `start` read the same option, so a dashboard built without the key does not bundle the module's components;
- it prints one line at startup, on the `antelope-cloud` log channel, saying that it is not running and that a deployed instance is meant to run without it.

A project whose build can install the module then keeps it in its `antelope.config.ts` with no condition around it: the same configuration starts the module in the checkout that has the key and leaves it out of the deployment that does not.

#### In an AntelopeJS Cloud development environment

A development environment that AntelopeJS Cloud runs for a project has nobody to approve a device code, so Cloud hands the module its connection through the `managed` option: a token limited to that one project, which can deploy and observe it, and the project's id. The starter passes both, read from `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID`, beside the `secretKey`, which the module still needs to run:

```typescript fragment
config: {
  secretKey: process.env.ANTELOPE_CLOUD_SECRET_KEY,
  managed: {
    token: process.env.ANTELOPE_CLOUD_TOKEN,
    projectId: process.env.ANTELOPE_CLOUD_PROJECT_ID,
  },
},
```

The module is then connected from its first start:

- The connection is read from the options, never stored: it writes nothing to the `connections` collection, and the token never reaches the browser or any answer of a route. The Connection page reads connected, with the project and "Managed by AntelopeJS Cloud" for the account and the credentials, and offers no Connect, Choose project, Disconnect or Sign out. Their routes refuse with `managed_connection`, and the module starts no device sign-in.
- The token reaches its project only. The workspace's endpoints, which list or create projects and read onboarding, answer it 403, so the module never calls them: the first-run setup treats Connect and Project as done, reads the project, and opens at Plan once `origin` is on GitHub. The Overview offers it until the plan is applied. Applying the plan creates no project and links no repository, which AntelopeJS Cloud keeps to the workspace's members: a project that builds another repository than the one this DMS works on stops the first-run setup at Repository, which names both. The Production of such a project holds nothing, so the apply fills it, and each stage you chose, with what the plan puts there: the app, with a volume for its files and its address, the dashboard, the databases the project's modules need, the app's connection to them and the variables AntelopeJS Cloud decides. The plan lists what each environment lacks, with where each variable's value comes from: generated, a reference to the database, an address, a folder of the volume, a fixed text, or yours to set. A secret the app and the dashboard share (`DMS_BOOTSTRAP_SECRET`, `DMS_HTML_RENDER_SECRET`) that only one of them holds is never generated for the other, since a secret cannot be read back to be copied: the plan lists it as held, it counts as missing, the apply does not call the project ready and a publish is refused until you remove the held value on the Variables page, after which the next apply generates the same new value for both. The app of a DMS also gets `DMS_SETUP_TOKEN`, the setup token its first admin registers with, generated and sent as a secret, the way AntelopeJS Cloud gives one to a development environment's app: the module neither answers nor logs it, and the AntelopeJS Cloud console's **Create the admin account** link on the app's page carries it. An apply generates it only for an app that lacks it, so a token an admin may have used is never replaced. The apply never deletes a value it did not write. The variables of this module's own config, such as `ANTELOPE_CLOUD_TOKEN`, are asked only of an environment that builds no branch, where the module runs. Every step reads the environment first, so applying again after a failure creates only what is missing, and a step AntelopeJS Cloud refuses is shown with its status and error code while the steps that do not need it still run. The apply's last step, for each environment it filled, has AntelopeJS Cloud build the environment (`POST .../environments/{id}/promotion` with the commit its branch holds on origin) when AntelopeJS Cloud never built one of its services, as the app and the database an apply just created: a push builds only a branch that moves, and a publish with nothing new is refused, so Production, whose `env/production` already holds the first version, would otherwise never start. The plan lists it as "Deploys v1 once its services exist" (the version tagged at the branch's tip, else the branch). An environment whose branch origin does not hold yet is left to its first publish, one that lacks what it needs to start is not asked, a build that is under way or serving is not asked again, and a refusal is recorded with its status and error code like any other step: the setup does not read Done until an apply gets the build accepted. When the apply's closing read of an environment fails, the apply reports that AntelopeJS Cloud could not confirm what it holds, with the status and error code it answered, instead of reporting an environment that lacks nothing. The steps read Done, and the page says the project is ready, only once AntelopeJS Cloud holds all of it. AntelopeJS Cloud runs a service on a read-only root filesystem, so an app that keeps its files with `@antelopejs/file-storage-local` cannot start without its volume. When AntelopeJS Cloud refuses the volume (409 past a ceiling of the workspace's plan, such as `cloud.errors.limits.volumes_per_workspace`, or a tier error for a plan with no volumes), the step fails with that status and error code and the page names the ceiling; the volume and the variable that points the files at it stay missing on the plan, the environment is not built, a publish is refused, and **Apply again** creates them once the workspace has room. A publish to an environment that lacks its app, a database or a variable the plan puts there is refused with `environment_incomplete` before anything is written, and names each lack. A promotion to one is refused the same way, before it pushes a branch or asks AntelopeJS Cloud to deploy. When AntelopeJS Cloud fails or refuses any read of what the environment holds, or no longer lists the environment, the publish and the promotion are refused too, with `environment_unconfirmed` (it carries the status and error code AntelopeJS Cloud answered) or `unknown_environment`: nothing is pushed on a state nobody confirmed, and trying again once AntelopeJS Cloud answers goes through.
- The module logs on its `antelope-cloud` channel each call of the Cloud API, with its method, path, status and error code, and each decision of the apply and of the publish check. A line never carries a token, a secret nor the value of a variable. A call that gave no answer or was refused is a warning, a write is information, and a read, the POST that reads the plan of the databases and the answer a device sign-in poll waits for (`authorization_pending`, `slow_down`) are debug output, so a sign-in nobody has approved yet does not warn at each poll.
- A request AntelopeJS Cloud refuses with a 403 shows `cloud_forbidden` ("AntelopeJS Cloud does not allow this token here") and leaves the connection connected. Only a 401 reads as a refused credential. A person's sign-in then reads as revoked, and the pages ask to sign in again. On a managed connection the pages name the environment's token and the routes refuse with `environment_token_revoked`. They offer no sign-in and promise no way to renew the token: AntelopeJS Cloud issues it for the development environment, and the module cannot ask for another.

The playground sets `apiUrl` from the `ANTELOPE_CLOUD_API_URL` environment variable. When the variable is unset or empty, the playground talks to the production API. It sets `secretKey` from `ANTELOPE_CLOUD_SECRET_KEY`, and falls back to a development-only key when the variable is unset or empty. It sets `managed` from `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID`: with both unset or empty the playground signs in with a device code, and the mock cloud API accepts the token `mock-managed-token` for the project `prj-acme-shop` to try the managed connection.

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

Open the URL the dashboard prints, complete onboarding to create the owner, then open **Modules → AntelopeJS Cloud**. The backend listens on port 5010 and the dashboard on port 3001.

To run the playground against the mock cloud API instead of the production API, build it with `pnpm build:test`, start it with `node dist-test/test/mock-cloud-cli.js --port 4010`, and start the backend with `ANTELOPE_CLOUD_API_URL=http://127.0.0.1:4010 pnpm dev`.

## Test it

| Command | What it runs |
| --- | --- |
| `pnpm run checks` | Typecheck, lint, format, knip, `pnpm test`, size, suppression and sync checks |
| `pnpm test` | The Vitest suite of `frontend-vue/` |
| `pnpm test:backend` | Builds the module and `src/test/`, then `ajs module test` boots the module with the playground's providers on an in-memory MongoDB |
| `pnpm test:backend:shard <index> <total>` | The same build, then shard `<index>` of `<total>` of the backend test files, split by the seconds `scripts/backend-shard-times.json` records per file. CI runs the backend tests as three shards. `node scripts/backend-shard.mts <index> <total> --list` prints a shard's files |
| `pnpm backend-shard:test` | The `node:test` suite of the shard split |
| `pnpm e2e` | Builds the mock cloud API, then runs `playwright test -c e2e` through the `@antelopejs/dms/e2e` kit: Playwright starts the mock cloud API, the kit starts one run of the playground with its own MongoDB, ports and built dashboard, and each journey of `e2e/journeys/` drives the dashboard in Chromium on a fresh database. `pnpm e2e --grep @smoke` runs the set a pull request runs |
| `pnpm leaks` | The leak check |
| `pnpm leaks:test` | The `node:test` suite of the leak check |
| `pnpm product-name` | Fails on any tracked text that names the product other than "AntelopeJS Cloud". `pnpm lint` runs it |
| `pnpm product-name:test` | The `node:test` suite of the product-name check |
| `pnpm build` | Compiles the published module to `dist/`, without the tests |
| `pnpm frontend:verify` | Builds and type-checks the frontend against the installed DMS |

Before the first `pnpm e2e`, install Chromium with `pnpm exec playwright install chromium`. The run takes free ports of its own, so it runs beside `pnpm dev` and `pnpm frontend:dev`; only its mock cloud API listens on the fixed port 4010, so stop a mock you started there. The first run builds the dashboard, which takes a few minutes; a later run reuses that build from `~/.cache/dms-e2e/frontend` while its inputs are unchanged. Each journey records its checks and a screenshot of each step under `evidence/<feature>/<journey>/` of the run's folder, in `DMS_E2E_RUNS` (the system temp folder's `dms-e2e/` by default), along with the run's logs.

CI picks the journeys by event. A pull request runs the `@smoke` journeys, or all of them once it carries the `ci:full` label; the merge queue, a manual dispatch and a push to `main` run all of them. Every run splits its journeys across two jobs with Playwright's `--shard`, and the nightly run merges the shards' reports.

The journeys build their repositories with a bare repository as origin. A journey that needs a GitHub remote names origin `https://github.com/acme/acme-shop.git` and maps that URL to the bare repository with `url.<bare>.insteadOf`, so the pages read a GitHub remote while every push stays on the machine. The mock cannot see a push, so a journey delivers one with `POST /__mock/push`.

No test calls a real AntelopeJS Cloud. The backend tests and the e2e run talk to a mock API, `src/test/mock-cloud.ts`, which records the method and path of every request it receives. Unknown routes answer 404 with `{ "error": "not_found" }`. It answers these Cloud API routes:

| Route | What it does |
| --- | --- |
| `GET /api/cloud/health` | Answers the health answer the tests set, `{ "status": "ok", "revision": "mock-revision" }` at start |
| `POST /api/cloud/cli/device` | Issues a new device code with the user code `MOCK-CODE`, a 1 s polling interval and a 15 min expiry |
| `POST /api/cloud/cli/token` | Answers 400 `authorization_pending` until the device code is decided, then a token for the workspace `Acme` once, `access_denied` or `expired_token`. A code traded already, or unknown, answers 400 `invalid_grant` |
| `GET /api/cloud/projects/` | Lists the workspace's projects, `acme-shop` at start, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}` | Answers one project with the environments and services the environment routes answer, a service `running` once it runs a revision and `pending` before, or 404, to a token it issued, and answers 401 to any other |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/resources` | Answers the databases the environment runs, `[]` at start. 404 for an unknown project or environment, 401 for a token it did not issue |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan` | Takes `{ "modules": [...] }` and answers the plan: what it would create, what already runs, what it cannot provide, the cost, the limits and the refusals of the workspace's tier. It knows the modules of its catalog (see `src/test/mock-cloud-resources.ts`) and ignores the others |
| `POST /api/cloud/projects/{id}/environments/{environmentId}/resource-plan/apply` | Creates what the plan lists, adds each database to the environment as a service no deployment ships a revision to, and answers `{ created, plan }`. Answers 409 with the error key of the plan's first refusal, such as `cloud.errors.resources.over_service_limit`, before any write, and 503 with `Retry-After` while it is set busy |
| `GET /api/cloud/projects/{id}/environments/{env}/variables` | Lists the variables of the environment's services. A secret's value is null, and so is the value of a variable that follows a published secret |
| `PUT /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Sets `{ value, secret? }`: 400 `invalid_value` for an empty value, 409 `variable_wired` for a variable that follows a resource, 422 `variable_refused` for the name the control route refuses. A new key is a secret unless `secret` is `false`; a held key keeps its kind |
| `DELETE /api/cloud/projects/{id}/environments/{env}/services/{svc}/variables/{key}` | Removes the variable, or answers 404 |
| `GET /api/cloud/projects/{id}/deployments` | Lists the project's deployments, newest first, filtered by `environmentId` and `status`. Answers 404 after `setProjectRoute(false)`, as the Cloud does until it ships the route |
| `GET /api/cloud/projects/{id}/environments` | Lists the project's environments. Each serves the last of its deployments that went live and targets its latest one. Its state is `sleep` while a service sleeps, `build` while its latest deployment rolls out, `waiting` before its first deployment, `live` while it serves one, and `failed` otherwise. `acme-shop` has `preview` and a protected `production` at start, each building `env/<name>` from `acme/acme-shop` |
| `GET /api/cloud/projects/{id}/environments/{environmentId}` | Answers one environment as the list does, or 404 |
| `GET /api/cloud/projects/{id}/environments/{environmentId}/health` | Answers each service's runtime as `running`, or `sleeping` after `setSleeping` |
| `GET /api/cloud/services/{id}/deployments` | Answers the service's active builds and revisions, each with its build's branch and commit |
| `POST /api/cloud/services/{id}/deployments/{revisionId}/rollback` | Moves the service back to the revision. Once every service of the environment runs one earlier deployment's revisions, it records a `rollback` deployment that serves them. Answers 409 for a revision it cannot go back to |
| `GET /api/cloud/services/{id}/logs` | Streams the service's lines as server-sent events from the line after `Last-Event-ID`, then each new one. Answers `not_deployed` for a service that runs no revision |
| `GET /api/cloud/deployments/{id}` | Answers one deployment, its builds and why it failed |
| `GET /api/cloud/deployments/{id}/progress` | Streams the deployment's status as server-sent events until it ends |
| `GET /api/cloud/builds/{id}/logs` | Streams the end of a build's log as server-sent events: the line naming the recipe, the newest `limit` lines oldest first, then `end`. A build is `build-<deployment id>`. Answers 404 for a build no deployment has and after `deployments.buildLogs.forget(id)`, and an `error` event during a log outage |
| `GET /api/cloud/onboarding/` | Answers that the workspace can create projects in `eu-central` or `us-east`, `eu-central` by default |
| `POST /api/cloud/projects/` | Creates a project `prj-<slug>` with a protected `production` environment. With a `repository` and a `branch`, Production builds that branch and has one service, `app`, building from the repository; without them it builds no branch and has no service. Answers 400 `cloud.errors.projects.invalid_slug` for a slug shorter than 2 characters or not a DNS label, 403 `cloud.errors.projects.repository_not_granted` for a repository the GitHub installation does not grant, and 409 `cloud.errors.projects.slug_taken` for a slug the workspace has |
| `GET /api/cloud/projects/{id}/repository` | Answers the repository the project links, else the one most of its services build from: `acme/acme-shop` for `acme-shop` at start |
| `PUT /api/cloud/projects/{id}/repository` | Links a repository the GitHub installation grants, `acme/acme-shop` at start. Answers 403 `cloud.errors.projects.repository_not_granted` for any other |
| `POST /api/cloud/projects/{id}/environments` | Creates an environment with the services of `cloneFrom`. Answers 400 `cloud.errors.project.invalid_branch` for a branch git rejects, then 409 `cloud.errors.limits.environments_per_project` past the plan's allowance, which has no limit at start, before it checks the name is free |
| `POST /api/cloud/projects/{id}/environments/{envId}/promotion` | Records a deployment of the commit sent, or of a branch tip, that ships a revision to each service building from the project's repository, and serves it unless the build was told to fail. Answers 409 `cloud.errors.promotion.no_repository` when the project builds from no repository, and 409 `cloud.errors.promotion.no_target_services` when no service of the environment builds from it |
| `POST /api/cloud/projects/{id}/environments/{envId}/deletion` | Deletes the environment. Answers 409 `cloud.errors.project.environment_protected` for a protected one |

At start, on `production`, the `web` service follows the `MONGO_URL` secret the `worker` service publishes as `MONGODB_URL`, and holds a plain `STRIPE_PUBLISHABLE_KEY` and a secret `STRIPE_SECRET_KEY`; `worker` holds a plain `MONGODB_URL` of its own. On `preview`, `web` holds a secret `STRIPE_SECRET_KEY`. The variables routes answer 401 to a token the mock did not issue, and 404 for a project, environment or service it does not have.

The mock holds each project's environments in one place, and every route that answers an environment reads them there. What an environment serves and targets follows from its deployments. At start those come from one story, `src/test/mock-cloud-story.ts`: on preview, #3 failed its build, #4 serves and #5 builds; on production, #2 served before #3, which serves, and #4 failed its health check. The log answers come from the same story. As on AntelopeJS Cloud, deployment numbers count up within each environment: a promotion, a push or a rollback takes the number after the environment's last deployment.

Every route below `/api/cloud/projects/` and the onboarding route answer 401 to a token the mock did not issue.

The mock also accepts `mock-managed-token` from the start, as the token of an AntelopeJS Cloud development environment. It reaches the project `prj-acme-shop` and what sits below it, and the services, deployments and builds, which are addressed by id. It answers 403 `cloud.errors.access.forbidden` on the list and creation of projects, on the onboarding route and on any other project. `POST /__mock/revoke` refuses it with 401 like every other token. The backend tests that run the module in a development environment call `withManagedConnection()` (`src/test/helpers/managed.ts`), which starts the module's options parser again with `managed` for the suite, and the `managed-development-environment` journey starts the playground's backend with `ANTELOPE_CLOUD_TOKEN` and `ANTELOPE_CLOUD_PROJECT_ID`.

The backend tests drive it in process. The e2e run starts it as its own process, `src/test/mock-cloud-cli.ts`, and drives it over HTTP:

| Route | What it does |
| --- | --- |
| `GET /__mock/requests` | Answers `{ "requests": ["GET /api/cloud/health"] }`, the requests received so far |
| `POST /__mock/health` | Sets the health answer to `{ "kind": "ok", "revision": "abc123" }` or to `{ "kind": "error", "status": 503 }` |
| `POST /__mock/device` | Decides the last device code: `{ "decision": "approve" }`, `"deny"` or `"expire"` |
| `POST /__mock/projects` | Sets the workspace's projects, each as `GET /api/cloud/projects/{id}` answers it: `{ "projects": [...] }`. Their environments build `env/<name>`, `production` is protected, and their services build from `acme/acme-shop` |
| `POST /__mock/slow-down` | Answers the next token trades with 429 `slow_down`: `{ "times": 1 }` for one |
| `POST /__mock/revoke` | Answers 401 to every token issued so far, the managed token included |
| `POST /__mock/managed-project` | Limits the managed token to another project: `{ "projectId": "prj-other" }` makes it answer 403 on `prj-acme-shop` |
| `POST /__mock/resources` | Sets the databases an environment runs: `{ "environmentId": "env-production", "resources": [...] }` |
| `POST /__mock/tier` | Sets the tier of the workspace's plan, `"pro"` at start: `{ "tier": "free" }` makes a preview environment, a third service and a second database refuse as the Free plan does |
| `POST /__mock/catalog` | Replaces the catalog of modules that need a database: `{ "entries": [...] }`. At start it holds `@antelopejs/mongodb`, `@antelopejs/redis` (from the Hobby tier), `@antelopejs/mysql` (from Pro) and `@antelopejs/postgres`, which it does not offer |
| `POST /__mock/volumes/refuse` | Refuses every volume a service asks for with a 409 and this error code, as AntelopeJS Cloud does past a ceiling of the workspace's plan: `{ "code": "cloud.errors.limits.volumes_per_workspace" }`; `{ "code": null }` accepts them again |
| `POST /__mock/apply-busy` | Makes the apply answer 503, as when another apply holds the lock: `{ "busy": true }` |
| `GET /__mock/variables` | Answers `{ variables, published, revealSecrets, refusedKey }`, secret values included |
| `POST /__mock/variables` | Replaces the variables state. `revealSecrets: true` makes the variables list answer secret values, as a cloud breaking its contract would. `refusedKey` names a variable every write of is refused, `null` for none |
| `POST /__mock/deployments/advance` | Moves a deployment to a status: `{ "deploymentId": "dep-preview-5", "status": "succeeded" }` |
| `POST /__mock/deployments/commit` | Starts a queued deployment of a pushed commit and answers `{ "deploymentId" }`: `{ "environmentId": "env-preview", "commit": "<sha>" }`. With `"buildFailure": "<summary>"` its build fails with that summary once it is advanced to `failed`; without it, it fails at the health check, or with `"failureKey": "<key>"`, such as `cloud.errors.builds.missing_port`, which the Cloud ends a deployment with after a build that succeeded. `advance` moves it on |
| `POST /__mock/deployments/log` | Appends a line to a service's logs: `{ "serviceId": "svc-production-web", "level": "error", "message": "…" }` |
| `POST /__mock/deployments/end-logs` | Ends a service's log streams for good: `{ "serviceId": "…" }` |
| `POST /__mock/deployments/drop` | Ends every open stream as a network drop would; `{ "outage": true }` also answers 503 to log reads until `restore` |
| `POST /__mock/deployments/restore` | Answers log reads again after an outage |
| `POST /__mock/deployments/sleep` | Scales a service to zero or wakes it: `{ "serviceId": "…", "sleeping": true }` |
| `POST /__mock/deployments/busy` | Answers the next log reads with 429 and `Retry-After: 30`: `{ "times": 1 }` |
| `POST /__mock/deployments/fail-rollbacks` | Answers a service's next rollbacks with 500: `{ "serviceId": "…", "times": 1 }` |
| `POST /__mock/deployments/project-route` | Serves the project deployments route, or answers it with 404: `{ "available": false }` |
| `POST /__mock/environments` | Sets a project's environments and replaces their deployments: `{ "projectId": "prj-acme-shop", "environments": [{ "id": "env-production", "name": "production", "serving": { "number": 2, "commit": "<sha>" }, "services": ["web"] }] }`. Each serves `serving` and targets `target`, `serving` unless it names another, such as `{ "number": 3, "commit": "<sha>", "status": "building" }`. Their services build from `acme/acme-shop` unless an environment names another `repository`, or `null` for none. A service is its name, or an object that also names its `dockerfilePath`, its `volume`, its `port`, whether it `isPublic`, and whether it is a `managed` database |
| `POST /__mock/plan` | Sets how many environments a project may hold: `{ "environmentsPerProject": 1 }` as on Free, `null` for no limit |
| `POST /__mock/github` | Sets the repositories the GitHub installation grants: `{ "repositories": ["acme/acme-shop"] }` |
| `POST /__mock/fail-next-build` | Fails the build of the next promotion or push: its deployment fails and the environment keeps serving what it served |
| `POST /__mock/push` | Takes `{ branch, commit }` and stands in for GitHub's push webhook: deploys the commit on every environment that tracks the branch |
| `POST /__mock/reset` | Forgets the requests, codes and tokens, and restores the default health answer, projects, resources, tier, catalog, variables, deployments, environments, plan, GitHub grants and answers |

The backend tests of the Resources page need modules to plan for. `ajs module test` takes the module's folder as the project folder and reads the project's modules from the `antelope.config.ts` it finds there, so those suites write one before each test and remove it after (`src/test/helpers/project.ts`). The file is ignored by git. The e2e run reads the playground's own `antelope.config.ts`.

The backend tests can also hold answers back in process, with `setLatency({ device, token })`: the device route's answer, and the answer that hands out a token, arrive that many milliseconds after the mock decided them. In process, `setEnvironments`, `setEnvironmentAllowance`, `grantRepositories` and `failNextBuild` do what the control routes do, `loseAnswers(count)` makes the next `count` Cloud API requests answer 502 once the mock acted on them, and `environmentsOf`, `linkedRepository` and `servicesOf` read what the mock holds. Each environment the mock lists builds `env/<name>` and answers on `https://<name>.acme-shop.example.test`. They read the variables the mock holds, secret values included, from its `variables` property. In process, `deployments` holds the same controls as `/__mock/deployments/*` (`deployCommit` for `commit`), plus `set(deployments)` to replace every deployment and `setLaterPages(mode)` to make the project route refuse, repeat, empty or ignore the cursor of the pages after the first, and records `rollbacks`, `logReads` and the `openStreams`.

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

Unpublished changes lists the files of the working copy that differ from the latest version: tracked and untracked files, without the ignored ones. It reads them through a copy of the user's index, so it never stages anything and git hashes only the files that changed. Its form publishes them as the next version. Versions lists every published version, and a version's page shows its release notes, its files and commits since the published version before it, and the environments it is on.

A version counts as published once origin holds its `release/v<N>` tag, the same tag object as the local one. The latest version is the newest published one. A local release tag that origin lacks, such as the one a refused push leaves, is pending: its commits stay unpublished, and the Changes page and the navbar panel say that the tag is saved locally and has not reached origin. Versions does not list it, and its page answers 404, as for a version that does not exist. While origin does not answer, every local version counts as published.

Publishing works on the git repository that one option names:

| Option | Default | What it does |
| --- | --- | --- |
| `repositoryPath` | The folder the process runs in | Root of the project's git work tree. A relative path resolves against the process's folder. |

The folder must be the root of a work tree, with an `origin` remote that answers, and HEAD must be on a branch other than an `env/*` one. Otherwise the page says why, and a publish is refused. The playground sets the option from `ANTELOPE_CLOUD_REPOSITORY`, else to `playground/.antelope/sandbox-repo`, which is no repository, so the playground never pushes to this module's origin.

A publish checks the repository and reads origin's refs, then runs four steps:

1. Commit: `git add --all`, then `git commit` as the signed-in DMS user. The step is skipped when the working copy has nothing to commit.
2. Tag: an annotated `release/v<N>` tag, N one more than the highest release tag, local or on origin. The tag message is the version name, "Version <N>" when left empty, then the release notes. The step is skipped when the publish pushes a pending version again.
3. Move: `git branch -f env/<name>` to the commit.
4. Push: the branch, the tag and `env/<name>` to origin in one `git push --atomic`.

AntelopeJS Cloud builds what `env/<name>` points to. One publish runs at a time, and none while a promotion pushes.

The environments a publish may move come from the project this DMS publishes: each durable environment that alone builds its own `env/<name>` branch, the release pipeline's stages first and in their order, so the form proposes the first stage the project has. Production only receives promoted versions once the project has a stage before it; a project with no Preview and no Staging publishes to Production. A publish to an environment the project does not have is refused before anything is written, and when no environment builds an `env/` branch the page says a publish would deploy nothing. A DMS that publishes no project, or whose project AntelopeJS Cloud does not answer for, offers the repository's own `env/*` branches except `env/production`, and Preview when it has none.

The publish names its commit, the SHA it pushes, once the commit step ended. The form shows, above **Deploy to**, what the version adds to the chosen environment, as the Resources page's `publish-note` route answers it: "This version adds a dependency: Redis", and a link to review the plan.

After the push, the publish dialog follows the four AntelopeJS Cloud steps (provision, build, health check, switch traffic) of the commit on the Cloud environment that builds `env/<name>`. It reads the Deployments page's `publish-steps?environment=<name>&commit=<sha>` route every 2 s until the deployment is live or failed, for 20 minutes at most, and stops after 5 failed reads in a row with a link to Deployments. It keeps reading while the dialog is closed. A failed deployment says the step it stopped at, with the build's summary, and what visitors see: "Visitors still see v15 on Preview: AntelopeJS Cloud kept it serving.", naming the serving deployment by the published version tagged on its commit, else by its number. The route says in words when no Cloud environment builds the branch, or the DMS is not connected. A publish that had ended before the page opened is not followed.

After a refused push, the next publish picks its version from where HEAD stands:

- HEAD is the pending version's commit and the working copy is clean: the publish skips the commit and the tag, then moves `env/<name>` and pushes that version's existing tag. The request needs no commit message, and its version name and release notes are not used: the form asks only for the environment. Any other publish needs a commit message.
- HEAD moved, for example after `git pull` merged origin's commits, or the working copy has edits: the publish commits them if any, then tags HEAD as a new version, numbered past every release tag, local or on origin. The pending tag stays in the local repository as it is and is never pushed, moved or deleted.

The pending tag names a commit without the commits origin added, so pushing it as the version an environment runs would ship a commit that is not HEAD. A tag is never moved, so the pulled HEAD takes the next number.

These rules hold:

- Only an `env/*` branch moves past a non-fast-forward, through `--force-with-lease` against the commit origin held when the publish began. No refspec carries `+`, since git lets `+` override the lease.
- A tag is never forced or replaced. The tag step fails when `release/v<N>` exists locally or on origin.
- A refused push changes nothing on origin, since it is atomic. The publish then says, for each ref, whether origin holds what it pushed. The commit and the tag stay in the local repository.
- When origin refuses the work branch because it holds commits this copy lacks, the failure says so: "origin has commits on develop that this copy does not have. Pull them, then publish again." Any other failure names the step and git's first error line, as in "The push failed: refs/heads/env/preview [rejected] (stale info)". The step's log keeps git's whole output.
- The pages list origin's branches and release tags only, and reuse them for 30 s per repository. They list them again as soon as origin's URL changes. A publish lists them afresh before it starts and after a refused push, and the next page read after a publish lists them again.
- Git runs with no shell and no terminal prompt. On Linux and macOS, git runs without the DMS's terminal, and ssh may not open a password dialog unless `SSH_ASKPASS_REQUIRE` says otherwise, so ssh fails rather than ask for a passphrase or a host key. The ssh the user configures (`core.sshCommand`, `GIT_SSH_COMMAND`, `~/.ssh/config`, an agent) still applies. A git call past its time limit is asked to stop, so it can remove its lock files, and killed 5 s later; git calls still running when the DMS exits are stopped too. A push may run for 15 minutes; any other git call is stopped after 60 s. Logs hide the user and password a URL carries.

The backend tests publish to a working repository with a bare repository as its origin, both rebuilt for each test.

## What's live widget

`AntelopeCloudDashboardEnvironments` shows each environment of the connected AntelopeJS Cloud project in one row: its name, the version it serves (`v15`, else the deployment number), its state and its address, with a link to Deployments. It reads the Deployments page's `/environments` route on mount and every 15 s while the page shows. The Deployments page puts it first. Any DMS dashboard page can place it the same way:

```typescript fragment
import { CustomComponent } from "@antelopejs/interface-dms/base/custom";

static live = CustomComponent("AntelopeCloudDashboardEnvironments").options({
  fetchUrl: "/dms/pages/modules/antelope-cloud/deployments/environments",
  deploymentsUrl: "/modules/antelope-cloud/deployments",
});
```

## Package release

The package is published to npm as `@antelopejs/dms-antelope-cloud`, public and with provenance, by `.github/workflows/release.yml`: a run by hand from `main` publishes a stable version, exact or the automatic increment, a push to `main` publishes a preview, and a pull request that carries the `preview` label publishes a `pr-<n>` preview on each push. It runs the organisation's public release workflow, which publishes through npm trusted publishing (OIDC): the repository holds no npm token. `release-it` bumps the version, writes `CHANGELOG.md` from the commits since the last `v*` tag, tags the release and creates the GitHub release.

The first version cannot go through the workflow: npm configures a trusted publisher on a package that exists. An owner of the `@antelopejs` scope does these once:

1. Publish the first version by hand from a clean checkout of `main`: `pnpm install --frozen-lockfile`, then `npm publish --access public --provenance=false`. A provenance statement can only be produced in CI, so that one publish goes without, and the flag is what overrides `publishConfig`.
2. Tag that commit `v<version>` and push the tag: the workflow reads the changelog from the last `v*` tag.
3. In the package's settings on npm, add the trusted publisher: repository `AntelopeJS/dms-antelope-cloud`, workflow `release.yml`, environment `npm-publish`.
4. Give the repository the `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` secrets the release workflow pushes its commit and tag with.

What a release ships is the `files` list of `package.json`: `dist/` and the sources of the Vue frontend. `pnpm leaks` unpacks the `pnpm pack` tarball and fails on a non-production host in it, on every pull request.

## License

[Apache-2.0](./LICENSE)

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                                     | Supported          | Tested with |
| ------------------------------------------- | ------------------ | ----------- |
| `@antelopejs/cloud-sdk`                     | `>=0.1.9 <0.2.0`   | `0.1.9`     |
| `@antelopejs/core`                          | `~1.25.0`          | `1.25.0`    |
| `@antelopejs/interface-api`                 | `>=0.3.4 <0.4.0`   | `0.3.5`     |
| `@antelopejs/interface-core`                | `>=0.5.3 <0.6.0`   | `0.5.3`     |
| `@antelopejs/interface-database`            | `>=0.4.5 <0.5.0`   | `0.4.5`     |
| `@antelopejs/interface-database-decorators` | `>=0.5.4 <0.6.0`   | `0.5.4`     |
| `@antelopejs/interface-dms`                 | `>=0.17.4 <0.18.0` | `0.17.4`    |

<!-- antelopejs-docs-compat:end -->
