# Releases

tickumami publishes two release channels from `main`:

- **Stable releases** (manual): SemVer-compatible CalVer tags `vYYYY.M.MICRO` managed by Release Please and marked as GitHub **Latest**.
- **Nightly prereleases** (automatic daily + manual): UTC date tags `YYYY.MM.DD-nightly` (no leading `v`), marked as GitHub **Pre-release** (`--latest=false`).

## Version format

Stable versions use `YYYY.M.MICRO` in UTC:

- `YYYY`: 4-digit UTC year (for example `2026`).
- `M`: unpadded UTC month `1`..`12` (valid SemVer for npm, Cargo, Expo, Chrome MV3, and Release Please).
- `MICRO`: starts at `0` each month and increments past the highest version in `.release-please-manifest.json` and existing `vYYYY.M.*` git tags.

`scripts/calver.mjs` computes and validates the next CalVer version:

```sh
node scripts/calver.mjs
node scripts/calver.mjs --release-as 2026.12.5
```

It rejects overrides, manifest entries or git tags ahead of the current UTC `YYYY.M` and validates any `--release-as` override strictly against `YYYY.M.MICRO`.

### Synchronized manifests

Every stable Release PR updates all version manifests atomically in a single commit:

- `.release-please-manifest.json`
- `package.json`
- `desktop/Cargo.toml`
- `desktop/Cargo.lock` (so `cargo clippy --locked` and `cargo test --locked` pass on Release PRs)
- `mobile/package.json`
- `mobile/app.json` (`$.expo.version`)
- `extension/manifest.json`

## Automatic daily nightlies

`.github/workflows/nightly-release.yml` runs on `main` every day at `03:17 UTC` (`17 3 * * *`) and can also be triggered manually via **Actions -> Nightly Release -> Run workflow**.

- Computes `YYYY.MM.DD-nightly` in UTC (no leading `v`).
- Skips cleanly if today's tag already exists or if `HEAD` has no new commits since the latest `????.??.??-nightly` tag.
- Creates a GitHub prerelease (`--prerelease --latest=false --generate-notes`, using `--notes-start-tag` from the previous nightly when one exists), keeping the latest stable release marked as **Latest**.
- Invokes `.github/workflows/release-artifacts.yml` with `channel: nightly`.

Because nightly tags omit the leading `v` and carry a `-nightly` suffix, Release Please ignores them and includes all intervening nightly commits in the next stable changelog.

## Cutting a manual stable release on `main`

Routine pushes to `main` never auto-open or churn a Release PR. Cutting a stable release is a deliberate two-step flow driven by `.github/workflows/release-please.yml`:

1. **Open or update the Release PR:** run **Actions -> Release Please -> Run workflow** on branch `main` (optionally setting `release_as` to an explicit `YYYY.M.MICRO`).
   - `scripts/calver.mjs` calculates the next CalVer version.
   - `release-please release-pr` opens or updates the Release PR bumping `CHANGELOG.md` and every version manifest listed above.
2. **Review and merge the Release PR:** wait for `all checks pass` and merge the Release PR into `main`.
   - The `push` to `main` runs `release-please-action` (`skip-github-pull-request: true`), which tags `vYYYY.M.MICRO`, publishes the **Latest** GitHub Release, and invokes `.github/workflows/release-artifacts.yml` with `channel: stable`.

## Published artifacts and container images

`.github/workflows/release-artifacts.yml` builds and publishes all release artifacts from the release tag (`refs/tags/<tag>`). It can also be run manually via **Actions -> Release Artifacts -> Run workflow** to rebuild and re-upload (`--clobber`) assets for an existing tag.

### GitHub Release assets

- `tickumami-macos.zip` (macOS `tickumami.app` bundle)
- `tickumami-windows.exe` (Windows desktop binary)
- `tickumami-extension.zip` (browser extension archive)
- `SHA256SUMS.txt` (SHA-256 checksums for the three release artifacts)

Android test builds stay in CI because they use the public debug key.

### GHCR container image

Published to `ghcr.io/echohello-dev/tickumami`:

- Stable channel: `:<tag>` (for example `:v2026.12.0`) and `:latest`
- Nightly channel: `:<tag>` (for example `:2026.12.29-nightly`) and `:nightly`

Manual artifact rebuilds push only the selected image tag and leave both channel aliases unchanged.

## Optional `RELEASE_PLEASE_TOKEN` setup

`.github/workflows/release-please.yml` uses `${{ secrets.RELEASE_PLEASE_TOKEN || secrets.GITHUB_TOKEN }}`.

- **Default (`GITHUB_TOKEN`):** works out of the box for creating tags, GitHub Releases, and Release PRs (with Actions PR creation enabled in repo settings), but GitHub suppresses `pull_request` CI workflows triggered by `GITHUB_TOKEN`.
- **With `RELEASE_PLEASE_TOKEN`:** configure a repository secret containing a fine-grained PAT or GitHub App installation token with `Contents: Read and write` and `Pull requests: Read and write` on `echohello-dev/tickumami`. Release PRs opened or updated by Release Please will then trigger `.github/workflows/ci.yml` (`all checks pass`) automatically under `main` branch protection.
