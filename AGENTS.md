# Working on tickumami

Follow the clean-room rules in README.md. Use public documentation and user exports for interoperability.

- Find shared task logic in `src/core`, HTTP and MCP in `src/server`, the PWA in `src/web`, and browser capture in `extension/`.
- Keep `docs/superpowers/specs/2026-12-28-tickumami-design.md` and the PR description in sync with the code.
- Add automated tests for behaviour changes and bug fixes. Run `pnpm check` at the root.
- In `desktop/`, run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`.
- In `mobile/`, run `pnpm typecheck && pnpm test`.
- Target `main`, stay up to date and require `all checks pass` in `.github/workflows/ci.yml`.
- Never commit databases, secrets, build output or evidence files.

## PR evidence

Keep sensitive material private. Include commands and results as text and fence redacted log excerpts.
Check CLI help for `--attach` and upgrade gh if needed. Attach shareable screenshots and videos directly.
Publish structured Markdown or HTML verification and test reports as PR artifacts.

```sh
gh pr edit <n> --attach '<file>#<alt>'
gh pr comment <n> --body '...' --attach <file>
gh pr-artifact publish <n> <file> [--attach '<file>#<alt>']
```

Read back the post and run `gh pr-artifact list <n>` to verify every upload, even after errors.
Partial uploads can change a post. Retry only missing files. Never create releases to host evidence.
