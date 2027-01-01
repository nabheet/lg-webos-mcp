# Releasing

Published to npm as `lg-webos-mcp` from GitHub Actions using npm trusted publishing with
OpenID Connect (OIDC). The single workflow `.github/workflows/ci.yml` is the trusted publisher.

- Push to `main`: runs typecheck, lint, tests and build; publishes when `package.json` holds a
  version that is not yet on the registry, then pushes the `vX.Y.Z` tag and creates the GitHub
  Release.
- `workflow_dispatch` on `main`: same as a push to `main`.
- Pull requests: lint and tests only.
- First publish only: the trusted publisher must exist on npmjs.com for the package, so the
  package must exist first. Confirm with npm that a one-time local
  `npm publish --access public` is the right bootstrap step before configuring the trusted
  publisher for this repository and `ci.yml`. Source:
  [Trusted publishing for npm packages](https://docs.npmjs.com/trusted-publishers/).
