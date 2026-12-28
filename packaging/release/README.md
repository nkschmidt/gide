# GIDE release operations

The release workflow builds native installers, verifies the shipped executable, and assembles a complete GitHub Release. The version in `applications/electron/package.json` must match the release tag. Packages are currently unsigned/ad-hoc signed; no publisher certificate or notarization account is required.

## Normal release

1. Update the version in the root, browser, Electron and `@gide/product` manifests, and the applications' exact `@gide/product` dependency. Update README, `NOTES.md` and the workflow dispatch default tag. Install with the lockfile, run `yarn test` and `yarn build`, then commit and push the source.
2. Dispatch `.github/workflows/release.yml` from that commit with the matching tag and `publish: true`, or push the matching version tag.
3. Each native job installs dependencies, runs the product and launcher tests, builds desktop/headless profiles, packages, and checks both real launch modes plus the native speech helper.
4. A successful job uploads `release-<platform>` artifacts, including its `BUILD-INFO`.
5. Publication merges verified platform artifacts, generates `SHA256SUMS`, uploads downloads to a draft, and publishes only when the complete platform set exists.

The `targets` JSON input can select a subset of native jobs. For example:

```json
[{"name":"windows-x64","os":"windows-2022"}]
```

A retry can pass `reuse_runs` as a JSON array of earlier run IDs containing already verified platform artifacts. Use only trusted runs for the same application version. A successful package job remains reusable even when another platform or the original publication job failed. Each `BUILD-INFO` records its actual source commit; do not disguise an older binary as a new build.

## Assemble without rebuilding

Dispatch with `publish_only: true`, `publish: true`, the matching `tag`, and the verified `reuse_runs`. The package matrix is skipped. Publication reads existing artifacts from those runs and merges files already staged in the release draft. The publication job requires `contents: write` for release assets and `actions: read` for artifacts in this repository; package jobs remain read-only.

## Hosted runner capacity and local fallback

GitHub sometimes cannot allocate macOS arm64 runners. A queue/capacity cancellation is not evidence that the application failed. Build on a matching local Mac instead, run all product/launcher tests, package and verify it:

```sh
yarn --cwd applications/electron build
node packaging/release/build.cjs package
node packaging/release/build.cjs verify
node packaging/release/build.cjs collect
```

`collect` copies versioned downloads and build information to ignored `release-assets/`. Stage only those verified files in a draft release using the already authenticated GitHub CLI. The normal publication job can merge them with remote native jobs. Never substitute host/target native modules or weaken the architecture checks to cross-package.

A local macOS package needs the official Node distribution's license (or `GIDE_NODE_LICENSE`). Native build inputs and model downloads are pinned and checksum-verified. Model weights, user credentials, repositories and task databases must not enter release archives.

## Scope of verification

Startup checks cover desktop UI/backend connection and headless HTTP/shutdown with isolated application data. They do not prove every microphone, GPU, external provider or keyring combination. The NixOS archive includes a pinned wrapper around the tested Linux AppImage; its build info explicitly distinguishes Linux package checks from a real NixOS desktop/keyring test.
