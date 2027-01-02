# Releases

Published to npm as `lg-webos-mcp` from GitHub Actions using npm trusted publishing with
OpenID Connect (OIDC). The trusted publisher is bound to this repository and workflow
`ci.yml`, with `npm publish` allowed. Package access is `public`; publishing access requires
two-factor authentication and disallows bypass 2FA tokens. Version 0.0.1 was the interactive
bootstrap publish (staged and approved on npmjs.com). The first CI publish validates the
trusted publisher binding; until then its npm status is Pending validation.

## Triggers (`.github/workflows/ci.yml`)

- Push to `main`: `test` runs typecheck, lint, tests, build and `node dist/cli.js --version`.
  `publish` runs only when a shipped file changed since the last stable `vX.Y.Z` tag.
  Non-shipping paths: `package-lock.json`, `.github/**`, `test/**`, `docs/**`, `scripts/**`,
  `.gitignore`, `biome.json`, `.markdownlint-cli2.jsonc`, and `package.json` changes limited
  to `version` or the inert devDependencies (`@biomejs/biome`, `@types/node`,
  `markdownlint-cli2`, `vitest`).
- Stable version: `max(newest stable vX.Y.Z tag, npm latest)` plus a patch; a
  `package.json` version already ahead of both is published as-is. Until the first stable
  `vX.Y.Z` tag exists, a push to `main` takes the first-release path and publishes
  regardless of the guard. The publish step retries
  transient failures up to 5 times, re-reads npm `gitHead` on a version conflict, then pushes
  the `vX.Y.Z` tag and creates the GitHub Release.
- `workflow_dispatch` on `main`: publishes the next `X.Y.Z-beta.N` to the `beta` dist-tag.
- `vX.Y.Z-beta.N` tag push: publishes that exact version to `beta` and creates a prerelease
  GitHub Release.
- Pull requests: `test` runs; a non-draft, same-repository, non-Dependabot PR also publishes
  `<package version>-beta.<run_number>` to the `beta` dist-tag and comments the version on
  the PR (`npm i lg-webos-mcp@beta`).
