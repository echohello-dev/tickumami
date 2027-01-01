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

## Exact-SHA CI gate

No tag, GitHub Release, release asset or GHCR image is published unless CI passed for the exact commit being released:

- `scripts/verify-ci.mjs` checks `gh run list --workflow ci.yml` for a completed, successful `push` run on `main` whose `headSha` is the exact commit SHA (or the commit a tag resolves to). Missing, pending, failed, cancelled or wrong-SHA runs are rejected.
- `.github/workflows/ci.yml` keys main-push runs by SHA and does not cancel them, so every commit merged to `main` can retain a completed CI result. Pull request and dispatched runs still cancel superseded runs for the same ref.
- Each path enforces the gate separately: nightly before creating its tag/release, stable before tagging a merged Release PR, and `release-artifacts.yml` validation before any build, asset upload or GHCR push (including manual rebuilds).

## Automatic daily nightlies

`.github/workflows/nightly-release.yml` runs on `main` every day at `03:17 UTC` (`17 3 * * *`) and can also be triggered manually via **Actions -> Nightly Release -> Run workflow**.

- Computes `YYYY.MM.DD-nightly` in UTC (no leading `v`).
- Skips cleanly if today's tag already exists or if `HEAD` has no new commits since the latest `????.??.??-nightly` tag.
- Verifies successful CI for the exact `GITHUB_SHA` before creating anything; if CI has not completed successfully on `main`, the run fails without creating a tag or release.
- Creates a GitHub prerelease (`--prerelease --latest=false --generate-notes`, using `--notes-start-tag` from the previous nightly when one exists), keeping the latest stable release marked as **Latest**.
- Invokes `.github/workflows/release-artifacts.yml` with `channel: nightly`.

Because nightly tags omit the leading `v` and carry a `-nightly` suffix, Release Please ignores them and includes all intervening nightly commits in the next stable changelog.

## Cutting a manual stable release on `main`

Routine pushes to `main` never auto-open or churn a Release PR. Cutting a stable release is a deliberate two-step flow driven by `.github/workflows/release-please.yml`:

1. **Open or update the Release PR:** run **Actions -> Release Please -> Run workflow** on branch `main` (optionally setting `release_as` to an explicit `YYYY.M.MICRO`).
   - `scripts/calver.mjs` calculates the next CalVer version.
   - `release-please release-pr` opens or updates the Release PR bumping `CHANGELOG.md` and every version manifest listed above.
   - `scripts/trigger-release-pr-ci.mjs` lists open PRs without the label search filter, filters the `autorelease: pending` label locally, retries up to a bounded number of attempts for eventual visibility, and fails explicitly if no Release PR appears. It then dispatches `.github/workflows/ci.yml` on the PR head branch so required CI checks attach to the exact PR head SHA.
2. **Review and merge the Release PR:** wait for `all checks pass` and merge the Release PR into `main`.
   - The `push` to `main` runs CI. `release-please.yml` is triggered by the completed `CI` workflow on `main` and only continues when that workflow succeeded.
   - Before tagging, `scripts/verify-ci.mjs --merged-release-pr --expected-sha <workflow_run.head_sha>` lists merged PRs without the label search filter, filters labels locally, requires exactly one merged untagged Release PR whose `merge_commit_sha` equals the triggering CI commit, verifies a successful CI `push` run for that exact SHA, and writes `verified=true|false`, `sha` and `pr` outputs. It skips with `verified=false` when no merged Release PR exists or the trigger commit does not match, and fails if multiple merged untagged Release PRs exist.
   - `release-please-action` (`skip-github-pull-request: true`) runs only when `steps.verify-release.outputs.verified == 'true'`, so a run without a verified matching merged Release PR cannot tag or publish anything. The action then tags `vYYYY.M.MICRO` on that verified merged commit, publishes the **Latest** GitHub Release, and invokes `.github/workflows/release-artifacts.yml` with `channel: stable`.
   - Release Please concurrency is keyed by `workflow_run.head_sha` for CI-triggered runs (`release-please-${{ github.event.workflow_run.head_sha || github.ref }}`) with `cancel-in-progress: false`, so a newer CI completion on another commit cannot cancel a pending release for the verified merge commit. Manual dispatches still share the `github.ref` group and serialize with each other.

## Published artifacts and container images

`.github/workflows/release-artifacts.yml` builds and publishes all release artifacts from the release tag (`refs/tags/<tag>`). It can also be run manually via **Actions -> Release Artifacts -> Run workflow** to rebuild and re-upload (`--clobber`) assets for an existing tag.

Its `validate` job checks the tag format and channel, confirms the GitHub Release exists, resolves the tag's commit SHA, and requires a successful CI `push` run for that exact SHA before any build or publish job starts. Manual rebuilds are gated the same way.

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

## Release PR CI without extra secrets

No `RELEASE_PLEASE_TOKEN` PAT or GitHub App secret is required. Release Please and CI dispatch use the built-in `GITHUB_TOKEN` (`${{ github.token }}`) with job-level `contents: write`, `pull-requests: write` and `actions: write` permissions.

Pull request events created with `GITHUB_TOKEN` do not automatically start normal workflow runs (or may wait for manual approval), so `.github/workflows/release-please.yml` explicitly dispatches `ci.yml` on the Release PR branch with `gh workflow run`. GitHub documents that `workflow_dispatch` events always create workflow runs even when triggered by `GITHUB_TOKEN` ([triggering a workflow from a workflow](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)).

- The dispatched CI run uses the same workflow, runners and `all checks pass` job as normal PR CI, and its result attaches to the Release PR head commit. The `changes` job treats `workflow_dispatch` as a desktop change so the full tree is checked.
- PR lookups for merged Release PR verification and Release PR CI dispatch avoid `gh pr list --label`, whose search index can lag behind a just-created or just-merged PR. Instead they use paginated non-label listings with local label filtering; CI dispatch retries with a bounded budget and fails explicitly rather than silently leaving a Release PR without CI.
- Repository setting **Allow GitHub Actions to create and approve pull requests** must remain enabled for `release-please release-pr` to open Release PRs with `GITHUB_TOKEN`. If the setting is disabled, the workflow fails instead of bypassing required checks.
- Required `all checks pass` protection stays enforced for the Release PR; no bypass or auto-merge is used.
