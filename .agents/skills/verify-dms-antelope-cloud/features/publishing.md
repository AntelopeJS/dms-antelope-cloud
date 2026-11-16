---
covers:
  - src/git/**
  - src/pages/changes.ts
  - src/pages/versions.ts
  - src/pages/version.ts
  - src/environments/publish-targets.ts
  - src/deployments/cloud-steps.ts
  - src/deployments/publish-read.ts
  - src/deployments/follow.ts
  - frontend-vue/app/**
  - frontend-vue/dms.frontend.ts
  - frontend-vue/i18n/**
docs:
  - README.md
specs:
  - publishing.spec.ts
  - publish-cloud.spec.ts -g "Redis|fails on AntelopeJS Cloud"
  - publish-environments.spec.ts
---

# Publishing

Unpublished changes lists the working copy's files and publishes them as the next version: a commit, a `release/v<N>` tag and a push of the environment branch. Versions lists every published version. The publish form offers the environments of the project, and a deployment the push starts is followed live.

## Journeys

- `the owner publishes the unpublished changes as a version` (`publishing.spec.ts`): file list with line counts, the four git steps reaching origin, Versions with v2 above v1 and its detail, a rejected push that leaves the change unpublished and the version saved locally, a publish after pulling, and the navbar chip's panel.
- `the owner sees the Redis the version adds, publishes it, and follows AntelopeJS Cloud to live without a reload` (`publish-cloud.spec.ts`): the resource note, the Cloud steps advancing with the deployment, "v1 is live on Preview".
- `a deployment that fails on AntelopeJS Cloud says which step failed and what visitors still see` (`publish-cloud.spec.ts`): "Failed at the build", "Visitors still see v1 on Preview", the link to the deployment.
- `the owner publishes to Staging right after the setup` (`publish-environments.spec.ts`, guards pull request 20): after a setup with Staging and Production, and before any `env/*` branch exists on origin, the form offers Staging first and no Preview; publishing moves `env/staging` and a Staging deployment goes live. It fails on the code before the fix: the form offered only Preview, and the publish pushed `env/preview`, which no environment of the project builds.
- `the owner publishes straight to Production when it is the project's only environment` (`publish-environments.spec.ts`, guards pull request 20): the form offers Production, publishing moves `env/production` and Production deploys. It fails on the code before the fix, whose request schema refused Production for every project, so a Production-only project could never deploy.

## How to get to it (owner POV)

- **Unpublished changes** in the sidebar, a commit message, an environment, **Publish to <Environment>**.

## Driving it

```bash
pnpm e2e publishing.spec.ts publish-cloud.spec.ts publish-environments.spec.ts
```

## Gotchas

- The specs rebuild `E2E_PROJECT` with a new bare origin each time, because the backend caches origin's refs per URL.
- The mock does not see a push: a spec delivers it with `POST /__mock/push` (`{ branch, commit }`), which deploys the commit on every environment that tracks the branch, or starts a queued deployment with `POST /__mock/deployments/commit`.
- Publishing a project whose environments the cloud does not answer for falls back to the repository's own `env/*` branches; `publish-targets.test.ts` drives it.
