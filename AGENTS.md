# AGENTS.md

Local stdio Model Context Protocol (MCP) server for LG webOS TVs over SSAP:
status, apps, deep links, remote keys, pointer, screenshots, settings and power.
Global OpenCode rules apply in addition to this file.

## Layout

- `src/ssap.ts`: SSAP WebSocket client (registration, requests, pointer socket,
  luna bridge, screenshot download).
- `src/manifest.ts`: unsigned registration manifest and permissions.
- `src/server.ts`: MCP server and every tool registration.
- `src/cli.ts`: `serve`, `setup`, `tvs`, `remove`, `status`.
- `src/config.ts`: TV profiles in `~/.config/lg-webos-mcp/config.json`.
- `src/deeplinks.ts`: per-app deep-link content formats.
- `src/discover.ts`, `src/wol.ts`, `src/pair.ts`, `src/tv.ts`: SSDP discovery,
  Wake-on-LAN packet, pairing, per-TV client cache.
- `test/`: vitest suites over a fake SSAP WebSocket server.
- `scripts/live-check.mjs`: manual live check against the TV in the default profile.
- `docs/TOOLS.md`: tool parameter reference.
- `docs/DESIGN.md`: design doc: layers, tool-to-endpoint matrix, trust boundaries,
  verified and open live-check lists.
- `.github/workflows/ci.yml`: lint, test, build, publish.

## Commands

Node 22 or newer. From a checkout:

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

Do not run the server against a real TV from tests: the suite uses a fake
WebSocket server on 127.0.0.1.

## Traps

- The signed `com.lge.test` manifest is rejected by current firmware with
  `403 Pairing rejected: blacklisted certificate detected`. Keep the unsigned
  manifest from `src/manifest.ts`; changing its permissions forces a new pairing.
- A TV in standby closes connections with `1008 Try Again Later (EWS)` before
  registration. Wake it first.
- Deep-link formats are per app. `tv_play` output carries a `note` saying whether
  the format is community-known or unverified; do not present unverified formats
  as tested.
- `tv_luna` is fire-and-forget: the TV returns no result for the luna call.
- `tv_setting` may need two calls: direct settings write, then the luna bridge.
- The connection is TLS only (`wss://host:3001`); the stored client key is never sent over
  plaintext. TLS encrypts but does not authenticate the TV (self-signed, no CA): the local
  network is the trusted boundary. Pointer socket URLs must be `wss:` on the paired host;
  `tv_pair` accepts local addresses only. Screenshots are returned as image content; the
  server writes no caller-named file.
- Publishing is npm trusted publishing from `ci.yml`; keep that filename.
- Never put the owner's real device values in code, tests, docs or examples
  (LAN IP, MAC address, exact model, serial, device name). Use synthetic values
  (`192.0.2.x`, `00:1a:2b:3c:4d:5e`); verification notes name the platform
  generation ("a 2024 LG webOS 24 TV"), not the exact model.
- Copyright holder in `LICENSE` is `Nabheet S. Sandhu`, matching the owner's git
  identity and other repos; never use any other surname.
- `--help` and `--version` arrive as flags, not commands: handle them with
  `flags.has(...)`, and check with `node dist/cli.js --help` after a build.
