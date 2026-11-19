# Feature map

One file per feature. `covers:` lists the source globs it owns and `docs:` the pages a verdict judges. Its **Journeys** list names each journey of `e2e/journeys/<feature>.mjs` by id, the id `pnpm e2e --grep` selects. A changed file no `covers:` glob matches fails the verdict (see Plan in [SKILL.md](../SKILL.md)).

| Feature | What the owner does | Journeys |
| --- | --- | --- |
| [smoke](smoke.md) | Signs in and browses the module, and sees the cloud API status. | `smoke` |
| [connection](connection.md) | Connects the workspace with a device code, chooses the project, disconnects. | `connect-choose-disconnect`, `refused-and-expired-codes` |
| [setup](setup.md) | Puts a new project online through the six first-run steps. | `first-run-setup` |
| [publishing](publishing.md) | Publishes unpublished changes to an environment of the project, and follows the deployment. | `publish-a-version`, `publish-follows-cloud-to-live`, `publish-cloud-failure`, `publish-to-staging-after-setup`, `publish-to-only-production` |
| [environments](environments.md) | Reads the release pipeline, promotes a version to the next stage, creates an environment and deletes one. | `promote-staging-and-plan-limit`, `create-and-delete-environment` |
| [overview](overview.md) | Reads what runs where, and what the project still lacks. | `overview-states` |
| [resources](resources.md) | Reviews the plan of an environment's databases and applies it. | `plan-apply-free-refusal` |
| [variables](variables.md) | Reads each environment's variables and replaces a secret. | `variables-and-secret` |
| [deployments](deployments.md) | Follows a deployment live, reads why it failed, rolls an environment back. | `follow-rollback-and-logs`, `whats-live`, `rollback-with-database` |
| [logs](logs.md) | Streams an environment's logs, filters them by level, searches them, and reads why they pause. | `level-filter-and-search`, `sleeping-environment`, `busy-log-reads`, and the logs steps of `follow-rollback-and-logs` |
| [module](module.md) | Starts the module with and without a `secretKey`. | none: backend tests and the live run |

## Gotchas

- `covers:` lists every source file a feature's pages read. A file two features read is listed in both.
- `follow-rollback-and-logs` drives deployments, then logs, in one journey. `--grep` selects a journey, never a step.
- A journeys module belongs to its feature alone. The mock (`src/test/mock-cloud*.ts`), the e2e helpers (`e2e/*.mjs`) and the configuration are shared: `verify.config.ts` lists them under `shared`, and a change to one runs every feature.
