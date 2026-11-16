# Feature map

One file per feature. `covers:` lists the source globs it owns, `docs:` the pages a verdict judges, and `specs:` the e2e tests that drive it. A changed file no `covers:` glob matches fails the verdict (see Plan in [SKILL.md](../SKILL.md)).

| Feature | What the owner does | Spec |
| --- | --- | --- |
| [smoke](smoke.md) | Signs in and browses the module, and sees the cloud API status. | `antelope-cloud.spec.ts` |
| [connection](connection.md) | Connects the workspace with a device code, chooses the project, disconnects. | `antelope-cloud.spec.ts` |
| [setup](setup.md) | Puts a new project online through the six first-run steps. | `environments-setup.spec.ts` |
| [publishing](publishing.md) | Publishes unpublished changes to an environment of the project, and follows the deployment. | `publishing.spec.ts`, `publish-cloud.spec.ts`, `publish-environments.spec.ts` |
| [environments](environments.md) | Reads the release pipeline and promotes a version to the next stage. | `environments-setup.spec.ts` |
| [overview](overview.md) | Reads what runs where, and what the project still lacks. | `environments-setup.spec.ts` |
| [resources](resources.md) | Reviews the plan of an environment's databases and applies it. | `resources.spec.ts` |
| [variables](variables.md) | Reads each environment's variables and replaces a secret. | `variables.spec.ts` |
| [deployments](deployments.md) | Follows a deployment live, reads why it failed, rolls an environment back. | `deployments.spec.ts`, `publish-cloud.spec.ts`, `rollback-with-database.spec.ts` |
| [logs](logs.md) | Streams an environment's logs, searches and filters them. | `deployments.spec.ts` |
| [module](module.md) | Starts the module with and without a `secretKey`. | none: backend tests and the live run |

## Gotchas

- `covers:` lists every source file a feature's pages read. A file two features read is listed in both.
- One spec file holds the journeys of several features, and one test of `deployments.spec.ts` drives deployments and logs in turn. Run a spec whole; `-g` selects a test, never a step.
- A spec file belongs to its features alone. The mock (`src/test/mock-cloud*.ts`), the e2e helpers and the configuration are shared: SKILL.md lists them, and a change to one runs every feature.
