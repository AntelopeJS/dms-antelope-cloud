# Repository checks

## Leak check

The repository is public. `pnpm leaks` fails when the working tree, the `pnpm pack` tarball, or any commit message or added line reachable from `HEAD` names one of these hosts:

- a host with `staging` in its name;
- a Kubernetes in-cluster service host: under the cluster-local domain, or a URL host ending in `.svc`;
- an `antelopejs.cloud` subdomain other than `api.antelopejs.cloud`.

A host is the host of a URL, or a dotted name without a scheme under `antelopejs.cloud`, `antelopejs.com`, `antelopejs.io` or the cluster domain. Any other dotted name without a scheme may be code or a file name (`environments.staging.app`, `vite.config.staging.ts`), so the check skips it: write a third-party host as a URL to have it checked. The check reads the host after a user name and password, and in a URL whose slashes are escaped (`https:\/\/`). A template in a URL host, such as `${slug}` or `<owner/name>`, reads as `_`, and the rest of the host is checked. The bare `antelopejs.cloud` passes, and so does the word `staging` alone, as in `env/staging`. The check prints one line per finding, with the file, the line and the host, and prints nothing when it passes. `scripts/check-leaks.mts` and its test name forbidden hosts on purpose, so the scan skips those two files and no other.

## Known limits

- A third-party staging host written without a scheme passes (`staging.acme.dev`). Its URL form fails.
- A code property chain that ends with the cluster-local domain's two labels fails, because every name under that domain is a host to the check.
- A name whose last label is `svc` is checked only as a URL host. Without a scheme it may be code, such as a `svc` property.
- The scan skips its own script and test file entirely, so a real host added to either one passes.

## Product-name check

`pnpm product-name` runs [`check-product-name.mts`](./check-product-name.mts). It fails on any tracked text that names the product other than "AntelopeJS Cloud". The all-capitals form of a banner and a lower-case identifier such as `antelope-cloud` pass. `pnpm lint` runs it, and `pnpm product-name:test` runs its `node:test` suite.
