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
---

# Publishing

Unpublished changes lists the working copy's files and publishes them as the next version: a commit, a `release/v<N>` tag and a push of the environment branch. Versions lists every published version. The publish form offers the environments of the project, and a deployment the push starts is followed live.

## Journeys

- `publish-a-version`, "the owner publishes the unpublished changes as a version": file list with line counts, the four git steps reaching origin, Versions with v2 above v1 and its detail, a rejected push that leaves the change unpublished and the version saved locally, a publish after pulling, and the navbar chip's panel.
- `publish-follows-cloud-to-live`, "the owner sees the Redis the version adds, publishes it, and follows AntelopeJS Cloud to live without a reload": the resource note, the Cloud steps advancing with the deployment, "v1 is live on Preview".
- `publish-cloud-failure`, "a deployment that fails on AntelopeJS Cloud says which step failed and what visitors still see": "Failed at the build", "Visitors still see v1 on Preview", the link to the deployment.
- `publish-to-staging-after-setup`, "the owner publishes to Staging right after the setup" (guards pull request 20): after a setup with Staging and Production, and before any `env/*` branch exists on origin, the form offers Staging first and no Preview; publishing moves `env/staging` and a Staging deployment goes live. It fails on the code before the fix: the form offered only Preview, and the publish pushed `env/preview`, which no environment of the project builds.
- `publish-to-only-production` (`@smoke`), "the owner publishes straight to Production when it is the project's only environment" (guards pull request 20): the form offers Production, publishing moves `env/production` and Production deploys. It fails on the code before the fix, whose request schema refused Production for every project, so a Production-only project could never deploy.

## How to get to it (owner POV)

- **Unpublished changes** in the sidebar, a commit message, an environment, **Publish to <Environment>**.

## Driving it

```bash
pnpm e2e --grep "publish-"
```

## Gotchas

- The journeys rebuild `E2E_PROJECT` with a new bare origin each time, because the backend caches origin's refs per URL.
- The mock does not see a push: a journey delivers it with `POST /__mock/push` (`{ branch, commit }`), which deploys the commit on every environment that tracks the branch, or starts a queued deployment with `POST /__mock/deployments/commit`.
- Publishing a project whose environments the cloud does not answer for falls back to the repository's own `env/*` branches; `publish-targets.test.ts` drives it.
