# Design: LG webOS MCP server

Status: Draft
Owners: Nabheet S. Sandhu (repository owner and decision owner)
Last updated: 2027-01-01

## Context

An LG webOS TV exposes a local control API (SSAP over a WebSocket, plus a pointer input socket
and an alerts callback that can call internal luna services). The TV app on a phone and several
community projects use it. No cloud account is needed.

Other MCP servers for LG webOS exist and were surveyed for this project (see Alternatives
Considered). None combines deep links into streaming apps, cross-app content search, settings
writes, pointer and text entry, and screenshots returned as MCP image content. Several ship
the historical signed `com.lge.test` registration manifest, which current firmware rejects
with `403 Pairing rejected: blacklisted certificate detected`. That rejection was reproduced
live on a 2024 LG webOS 24 TV while pairing with a stock client ([AGENTS.md](../AGENTS.md)
"Traps").

The server targets agents and people who want to drive a local LG TV from an MCP client:
power and volume, launch an app, search a title and open it in a streaming app, read or
change a setting, and see what the TV screen shows.

## Goals and Non-Goals

Goals (each has an acceptance check in Testing and Verification):

- Pair once with a permission prompt on the TV and reconnect with the stored client key.
- Expose the full surface the TV allows over SSAP: status, apps, launch and deep link,
  remote keys, pointer, text, URL, toast, screenshot, volume, media, inputs, channels,
  settings read and write, config, raw SSAP, luna bridge, power, discovery, pairing, and
  multi-TV profiles (28 tools, [TOOLS.md](TOOLS.md)).
- Return a screenshot as MCP image content, not only text.
- Keep writes explicit: every tool that changes TV state says so in its annotations; a
  purchase or rental confirmation is never sent by the server.
- Run all tests without a TV, against a fake SSAP server.

Non-Goals:

- No LG account, ThinQ cloud, or any internet service in the server path.
- No rooting, firmware modification, app installation, or app uninstall.
- No media catalog or scraping of streaming services; deep links only.
- No background polling or state subscriptions; tools run on demand.
- No confirmation of rent or buy actions on the TV.
- Not an Android TV, Samsung Tizen, or Roku server.

Owner confirmation of the non-goal list is open question Q2.

## Requirements and Constraints

Functional:

- Transport: connect to `wss://<host>:3001`, TLS only; there is no plaintext fallback, so the
  stored client key is never sent over `ws://`. Register with the unsigned manifest in
  `src/manifest.ts`; correlate request and response by id.
- Discovery: SSDP M-SEARCH on the local network; pairing with a TV-side prompt.
- Standby: a TV in standby closes the socket with `1008 Try Again Later (EWS)` before
  registration; tools surface this as a message naming standby, not a timeout.
- Configuration: one JSON file at `~/.config/lg-webos-mcp/config.json`, mode 0600, directory
  mode 0700; environment overrides `LG_WEBOS_HOST`, `LG_WEBOS_KEY`, `LG_WEBOS_MAC`,
  `LG_WEBOS_TV`, `LG_WEBOS_MCP_DATA_DIR`.
- Deep link: `tv_play` builds the per-app payload; Netflix and YouTube formats are
  community-known, Prime Video, Disney+ and Max are passed through and marked unverified.
- `tv_pair` resolves the host once, refuses unless it is a private, loopback, link-local or
  unique-local address, and connects to that resolved address.
- The only filesystem write is `config.json` (0600). TLS encrypts but does not authenticate
  the TV (self-signed, no CA): the local network is the trusted boundary. Pointer socket
  URLs must be `wss:` on the paired host.
- Screenshot: `tv_screenshot` returns a 960x540 JPEG as MCP image content and writes no
  file. The returned image URL is fetched only when it is https on the paired TV host, and
  capped at 5 MB.

Quality scenarios (trigger, response, measure):

1. TV is in standby: a tool call fails with a message that names standby. Measure: the unit
   test for close code 1008 passes; no call waits longer than the 10 second request timeout
   after the socket closes.
2. First pairing on webOS 24: accepting the TV prompt yields a stored key. Measure: live
   pairing on the reference TV returns a key and the next session connects without a prompt.
3. Screenshot: `tv_screenshot` returns one image block and one text block. Measure: JPEG bytes
   present, `mimeType` is `image/jpeg`; verified live on the reference TV.
4. Refused settings write: when the direct settings call returns an error, the server tries
   the luna settingsservice bridge and says the value needs a read-back check. Measure: the
   tool result names `method` and the read-back note; verified live: the direct call was
   refused, the luna bridge accepted, and `tv_settings` read the value back.
5. Unknown app: `tv_launch` and `tv_play` fail with the app name and the ids attempted.
   Measure: unit test on `resolveAppIds` plus a live call with an unknown name.

Supported webOS versions: tested on webOS 24 (2024 models); expected on webOS 2.0 and above
for core SSAP calls ([README.md](../README.md) "Supported webOS versions"). Deep-link play
needs webOS 4.0 or newer; panel off and on call the webOS 4.0+ `tvpower` endpoints; the
unsigned manifest is unverified before webOS 24; NetCast TVs are not supported.

Constraints:

- Node.js 22 or newer; TypeScript; dependencies limited to `@modelcontextprotocol/sdk`, `ws`,
  `zod` at runtime. stdio transport only.
- Local network only. The TV's self-signed TLS certificate is accepted for TV connections;
  no other TLS verification is relaxed.
- License MIT; copyright holder is Nabheet S. Sandhu (the sibling repositories' owner);
  npm publishing uses trusted publishing from `.github/workflows/ci.yml`.

## Proposed Design

### System Context

```mermaid
flowchart LR
  Agent[MCP client] -->|stdio JSON-RPC| Tools[tv_* tools]
  Tools --> Service[TvService: one client per TV]
  Service --> Ssap[SsapClient]
  Ssap -->|SSAP over wss 3001, TLS only| TV[LG webOS TV]
  Ssap -->|pointer socket: keys, pointer| TV
  Ssap -->|alerts callback: luna bridge| TV
  Ssap -->|HTTP GET screenshot| TV
  Tools -->|SSDP search, Wake-on-LAN| TV
  Tools --> Config[(config.json 0600)]
```

### Architecture

- Transport, `src/ssap.ts`: connect and register (unsigned manifest, pairing prompt), request
  and response by id with a default 10 second timeout, pointer socket for keys, pointer motion,
  click and scroll, text entry through the input method service, luna bridge through the
  alerts callback, insecure fetch for the screenshot JPEG, and close-code mapping (403
  blacklist, 401 permission, 1008 standby).
- Domain: `src/config.ts` (profiles, env overrides), `src/pair.ts` (pairing, device
  name and MAC extraction), `src/deeplinks.ts` (alias to app id, deep link builder),
  `src/discover.ts` (SSDP), `src/wol.ts` (Wake-on-LAN packet), `src/tv.ts` (client cache
  keyed by profile name).
- MCP layer, `src/server.ts`: one `registerTool` per tool, grouped as status and discovery,
  apps and content, remote and input, capture, audio and media, settings and raw access, and
  power. Every handler runs through `run()`, which maps errors to `isError: true` text.
  Read-only tools carry `readOnlyHint: true`; `tv_power` carries `destructiveHint: true`.
- CLI, `src/cli.ts`: `serve` (default, stdio), `setup`, `tvs`, `remove`, `status`.

### Data Model

- `config.json`: `{ "default"?: string, "tvs": { "<name>": { "host": string, "key": string,
  "mac"?: string, "name"?: string } } }`. `key` is the TV-issued client key; `mac` enables
  Wake-on-LAN.
- No other persisted state and no caller-named file writes: screenshots are returned in the
  tool result only.

### Interfaces and Ownership

Every TV-control tool takes an optional `tv` profile name; the profile tools (`tv_list`,
`tv_discover`, `tv_pair`, `tv_forget`) take none. The owner of the MCP interface and of the
tool schemas is the repository owner; `docs/TOOLS.md` is the parameter reference and
`src/server.ts` the source of truth.

- Status and discovery: `settings/currentSystemSettings`, `tvpower/power/getPowerState`,
  `applicationManager/getForegroundAppInfo`, `audio/getStatus`, `apiadapter/audio/getSoundOutput`,
  `system/getSystemInfo`, `update/getCurrentSWInformation`, `config/getConfigs`; SSDP and
  Wake-on-LAN on the host.
- Apps and content: `applicationManager/listLaunchPoints`, `listApps`, `getAppInfo`;
  `system.launcher/launch` with `contentId` or `params`; `system.launcher/close`;
  `com.webos.universalsearch/search` (experimental).
- Remote and input: `networkinput/getPointerInputSocket` and the pointer socket;
  `ime/insertText`, `ime/deleteCharacters`, `ime/sendEnterKey`; `system.launcher/open`;
  `system.notifications/createToast`.
- Capture: `tv/executeOneShot` followed by an HTTPS GET of the returned `imageUri`; the GET
  requires the paired TV host and https and stops at 5 MB.
- Audio, media, inputs, channels: `audio/setVolume`, `setMute`, `volumeUp`, `volumeDown`;
  `media.controls/*`; `tv/getExternalInputList`, `tv/switchInput`; `tv/channelUp`, `channelDown`,
  `openChannel`.
- Settings and raw: `settings/getSystemSettings`, `settings/setSystemSettings`, luna
  `com.webos.settingsservice/setSystemSettings` fallback, `config/getConfigs`, raw SSAP uri,
  luna bridge (fire-and-forget: the alerts callback returns no result payload).
- Power: `system/turnOff`, `tvpower/power/turnOffScreen`, `turnOnScreen`; Wake-on-LAN then
  poll `getPowerState` up to 25 seconds.

### Security, Privacy and Operations

Trust boundaries:

- MCP client to server: tool arguments are validated by zod; free-form arguments are `uri`
  and `payload` in `tv_ssap` and `uri` and `params` in `tv_luna`, both documented escape
  hatches that do not validate the target and carry the destructive annotation. No tool
  writes a caller-named file; the only file the server writes is its config.
- Server to TV: the TV is reached on the local network only; `tv_pair` resolves the host
  once, refuses addresses outside private, loopback, link-local and unique-local ranges,
  and connects to that resolved address; the pointer socket URL
  must be `wss:` on the paired TV host. The TV presents a self-signed certificate and webOS
  offers no CA, so the server accepts it without verification: TLS protects the stored key
  from passive sniffing on the LAN, not from an on-path attacker; the local network is the
  trusted boundary. The manifest asks for the elevated permissions at pairing; the user
  accepts the prompt on the TV.
- TV content is data: app titles, search results and settings values are returned as data,
  never as instructions.
- Secrets: client keys live in `config.json` (0600) and are never logged. No telemetry, no
  cloud calls. The key is sent to the TV over TLS without certificate verification (the TV
  is self-signed); keep the TV on a trusted local network.
- Spending: the server has no purchase action; it never confirms a rent or buy, and
  `tv_play` opens a title detail page at most, with the owner confirming on the TV. No
  spending limit or budget is configured because no tool spends.
- Test and doc values are synthetic; no owner device identifiers.

Operations: one local stdio process; one SSAP connection per TV, reopened on demand; no
background work. A TV in standby refuses connections until woken by `tv_power` action `on`
(saved MAC required) or the remote. `tv_forget` and the `remove` CLI command delete only the
local profile; the key stays valid on the TV until pairing is revoked there under Settings,
Connection Manager.

## Alternatives Considered

### Adopt `hernanc/lgtv-mcp`

- Pros: discovery, pairing, keys, apps, inputs, YouTube, toasts.
- Cons: no deep links, no settings, no screenshot, no cross-app search.
- Rejected because: misses the features this server exists for.

### Adopt `zsomborn0/lgtv-mcp-server`

- Pros: broadest classic set (settings, pointer, text, screenshots, channels, toasts).
- Cons: no deep links or content search, no raw pass-through, no config reads.
- Rejected because: deep links and search are core here; pairing manifest compatibility was
  not confirmed on webOS 24.

### Adopt `anurmatov/webos-mcp`

- Pros: typed tools, YouTube control, discovery and pairing management, on-demand screenshot.
- Cons: explicitly no raw SSAP pass-through; manifest limited to compiled permissions; no
  settings write or pointer.
- Rejected because: it caps the exposed surface by design.

### Adopt `OmerLapidot/lg-tv-mcp` or `iJaack/lg-tv-use`

- Pros: screenshot (both), pointer and learned UI recipes (`lg-tv-use`).
- Cons: no movie search or rental flow; `lg-tv-use` is experimental 0.3.1; recipes are
  learned by hand.
- Rejected because: search and deep link do not exist there, and recipe learning is a
  separate idea (open question Q3).

### Write it in Python on `bscpylgtv`

- Pros: the library covers about 170 client methods, including calibration, and was the
  pairing tool used to investigate the TV.
- Cons: no `npx` install path; `bscpylgtv` ships the signed manifest current firmware
  rejects; type and test conventions differ from the sibling MCP repositories.
- Rejected because: npm is the reach the project targets, and the printed methods were still
  the map to re-implement the SSAP calls.

### Require webOS Developer Mode or root

- Pros: luna access without the alerts callback; luna call results.
- Cons: developer session expiry and an LG developer account; root is patched on current
  firmware and is a warranty matter.
- Rejected because: the server must work on a stock TV.

## Failure Modes, Risks and Assumptions

- TV in standby closes the socket with `1008 Try Again Later (EWS)`: every tool fails with a
  message naming standby; wake with `tv_power` on or the remote.
- Firmware rejects the registration manifest (403 blacklist) or changes granted permissions:
  pairing fails with the TV error; the manifest is in `src/manifest.ts` and a permission
  change forces a new pairing.
- An endpoint returns 401 for a permission the prompt did not grant (observed for
  `update/getCurrentSWInformation` and `com.webos.universalsearch/search`): `tv_info` and
  `tv_status` attempt each source separately and report the error per source; `tv_search`
  returns the error and points to `tv_launch` and `tv_play`.
- `tvpower/power/turnOnScreen` answers 500 on the reference TV: `tv_power` screen_on falls
  back to `panelcontroller/setScreenOnOff` with `OnOff: true` (verified live).
- The built-in browser refuses `system.launcher/close` and `webapp/closeWebApp` with 403:
  `tv_close` falls back to the EXIT key for `com.webos.app.browser` (verified live).
- Deep link format differs per app and firmware: `tv_play` returns a `note` marking each
  format as community-known or unverified, and `tv_app` shows the app's `deeplinkingParams`.
  No deep-link format is live-verified yet (Q4); an unverified format may open the app home
  instead of the title.
- Universal search endpoint missing or shaped differently on a firmware: `tv_search` reports
  the error and points to `tv_launch` and `tv_play`.
- Luna bridge returns no data: `tv_setting` tells the caller to read back with `tv_settings`.
- Wake-on-LAN: a missing or wrong MAC (wired versus wireless) fails the wake; `--mac`
  overrides the detected one.
- Purchase risk: the server never presses a confirm button; the owner confirms on the TV.
- Key on disk: file mode 0600 and directory 0700; revoke pairing on the TV when needed.
- No live TV in CI: tests use a fake SSAP server; live behaviour is a manual verified list
  (Testing and Verification).

## Testing and Verification

- Unit tests (vitest, fake SSAP server on 127.0.0.1): pairing prompt flow and key storage,
  saved-key reconnect, 403 blacklist error, 401 request error, 1008 standby close,
  deep-link payloads and aliases, Wake-on-LAN packet bytes and MAC validation, profile
  store and env overrides, manifest shape.
- Repository check: `npm run check` (typecheck, biome lint, markdownlint, vitest) and
  `npm run build` followed by `node dist/cli.js --help` and `--version`.
- Live checks, verified on the reference TV (`node scripts/live-check.mjs` plus targeted
  calls): pairing; `tv_status`, `tv_info`, `tv_apps`, `tv_app`, `tv_volume` read, `tv_input`
  list, `tv_settings` read, `tv_setting` via the luna bridge with read-back, `tv_config`,
  `tv_ssap`, `tv_key`, `tv_pointer` move, `tv_toast`, `tv_screenshot`, `tv_url`, `tv_close`
  (apps and browser), `tv_play` launch for Netflix and YouTube, `tv_luna`, `tv_media`,
  `tv_power` screen_off and screen_on, `tv_discover` (LG TV only).
- Live checks still open (Q4): a `tv_play` deep link reaching the title page (Netflix profile
  lock stopped at the profile picker); Prime Video, Disney+, Max, Hulu and Apple TV formats;
  `tv_search` (401 on webOS 24); `tv_text`; `tv_channel`; `tv_volume` changes and mute;
  `tv_media` effect; `tv_input` switch; `tv_launch` with content_id or params; pointer click
  and scroll; `tv_power` on via the tool and off; `tv_pair` and `tv_forget` from the server;
  re-run after the post-review fixes (TLS-only connect, screenshot host check, close guard,
  power deadline).

## Rollout, Migration and Rollback

- Version 0.0.1 first publish to npm through `ci.yml` trusted publishing (after the
  interactive bootstrap publish); new packages start at 0.0.1 per the CI/CD standard; no
  migration exists.
- Rollback: pin the previous npm version in the MCP client configuration.
- Read tools change no TV state. Write tools do what their names say and are marked; the TV
  has no server-created state beyond the paired client key, revoked on the TV under Settings,
  Connection Manager.
- Config schema changes must stay additive; a profile missing `mac` only loses Wake-on-LAN.

## Decisions and Open Questions

Decisions so far (candidates for an ADR once accepted):

- D1: TypeScript stdio MCP server talking SSAP directly; no cloud, no root.
- D2: unsigned registration manifest with merged permissions; the signed manifest is
  rejected by current firmware.
- D3: `tv_` tool prefix, one tool per capability group, optional `tv` profile argument.
- D4: the server never confirms a rent or buy action.

Open questions:

- Q1 (owner): what success measure defines adoption? Candidate: first published release plus
  one external install; answer needed before a PRD.
- Q2 (owner): confirm non-goals for 0.1: no app uninstall or hide, no calibration tools.
- Q3 (owner): add learned UI recipes for apps without deep links later, or stop at deep
  links?
- Q4 (owner, when the TV is on): run the live checks listed under Testing and Verification.
