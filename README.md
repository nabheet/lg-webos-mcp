# lg-webos-mcp

Model Context Protocol (MCP) server for LG webOS TVs over the local network. It talks to the
TV's own webOS control API (SSAP) with no cloud account and no LG app, and covers what the
other webOS MCP servers leave out: deep links into streaming apps, cross-app content search,
settings reads and writes, raw luna calls, pointer and text entry, and JPEG screenshots
returned as MCP image content.

## Why this one

| Capability                  | lg-webos-mcp | Other servers                |
| --------------------------- | ------------ | ---------------------------- |
| Pairing on current firmware | yes          | several fail (403 blacklist) |
| Apps: list, launch, close   | yes          | yes                          |
| Deep-link play by title     | yes          | no                           |
| Cross-app content search    | yes          | no                           |
| Remote keys, pointer, text  | yes          | partly                       |
| Screenshots as image        | yes          | some                         |
| System settings read/write  | yes          | some                         |
| Config, raw SSAP, luna      | yes          | rare                         |
| Wake-on-LAN, panel on/off   | yes          | some                         |
| Multiple TV profiles        | yes          | some                         |

"Pairing on current firmware" means the server registers with an unsigned manifest whose
permission list carries the elevated permissions; current firmware rejects the old signed
`com.lge.test` manifest with `403 Pairing rejected: blacklisted certificate detected`.

## Install

Add the server to your MCP client. Node.js 22 or newer is required.

Claude Code:

```sh
claude mcp add lg-webos -- npx -y lg-webos-mcp
```

Claude Desktop, OpenCode, or any JSON MCP config:

```json
{
  "mcpServers": {
    "lg-webos": {
      "command": "npx",
      "args": ["-y", "lg-webos-mcp"]
    }
  }
}
```

## Supported webOS versions

| webOS version            | Status        | Notes                                             |
| ------------------------ | ------------- | ------------------------------------------------- |
| webOS 24 (2024 models)   | tested        | Live checks listed under Notes and limits         |
| webOS 25 and 26 (2025+)  | expected      | Same SSAP API; unsigned manifest targets this era |
| webOS 2.0 to 6.0, 22, 23 | expected      | Core calls; manifest and deep links not checked   |
| NetCast (pre-webOS)      | not supported | No SSAP interface                                 |

- "Tested" means exercised live on a 2024 webOS 24 TV. "Expected" is unverified here: it
  rests on the [Home Assistant webOS TV integration](https://www.home-assistant.io/integrations/webostv/)
  ("webOS 2.0 and above") and LG's
  [Application Manager reference](https://webostv.developer.lge.com/develop/references/application-manager);
  only webOS 24 was exercised.
- Deep-link play (`tv_play` with `contentId` or `params`) needs webOS 4.0 or newer, the
  version that introduced the deep-link launch parameters.
- Panel off and on (`tv_power` `screen_off`, `screen_on`) call the webOS 4.0+ `tvpower`
  endpoints; older TVs use different endpoints that are not implemented.
- The unsigned registration manifest targets current firmware (webOS 24 and later, after LG
  began rejecting the signed `com.lge.test` certificate). On webOS 2.0 to 6.0 it is
  unverified.
- The TV must allow network control: enable LG Connect Apps in the network settings (older
  models) or Mobile TV On (newer models). Wake-on-LAN needs Mobile TV On / Turn on via Wi-Fi
  (webOS 3.0 and newer).

## Pair a TV

```sh
npx -y lg-webos-mcp setup
```

The command finds the TV with an SSDP search, the TV shows a permission prompt, and after you
accept it the profile is saved to `~/.config/lg-webos-mcp/config.json` (mode 0600).

Options: `--host IP` skips the search, `--name living-room` names the profile, `--mac` stores
the MAC address Wake-on-LAN needs.

Other commands: `lg-webos-mcp tvs`, `lg-webos-mcp remove NAME`, `lg-webos-mcp status [NAME]`.

Environment overrides: `LG_WEBOS_HOST`, `LG_WEBOS_KEY`, `LG_WEBOS_MAC`, `LG_WEBOS_TV`,
`LG_WEBOS_MCP_DATA_DIR`.

## Tools

Every TV-control tool takes an optional `tv` profile name; without it the default profile is
used. The profile tools `tv_list`, `tv_discover`, `tv_pair` and `tv_forget` take none.
Full parameter reference: [docs/TOOLS.md](docs/TOOLS.md); design, tool matrix and trust
boundaries: [docs/DESIGN.md](docs/DESIGN.md).

| Tool            | What it does                                        |
| --------------- | --------------------------------------------------- |
| `tv_status`     | Power state, foreground app, audio status           |
| `tv_info`       | System info, software version, device name          |
| `tv_list`       | Saved TV profiles and the default                   |
| `tv_discover`   | SSDP search for TVs on the network                  |
| `tv_pair`       | Pair with a TV and save the profile                 |
| `tv_forget`     | Remove a saved profile                              |
| `tv_apps`       | Installed apps                                      |
| `tv_app`        | One app with its deeplinking parameters             |
| `tv_launch`     | Launch an app, with optional contentId or params    |
| `tv_play`       | Open a title in a streaming app by deep link        |
| `tv_close`      | Close an app or the foreground app                  |
| `tv_search`     | TV universal content search (experimental)          |
| `tv_key`        | Remote keys: HOME, BACK, arrows, ENTER, digits, ... |
| `tv_pointer`    | Magic Remote pointer move, click, scroll            |
| `tv_text`       | Text entry, delete characters, enter key            |
| `tv_url`        | Open a URL in the TV browser                        |
| `tv_toast`      | On-screen notification                              |
| `tv_screenshot` | 960x540 JPEG screenshot as image content            |
| `tv_volume`     | Read or change volume and mute                      |
| `tv_media`      | Play, pause, stop, rewind, fast forward             |
| `tv_input`      | List or switch HDMI and other inputs                |
| `tv_channel`    | Channel up, down or set by id                       |
| `tv_settings`   | Read system settings                                |
| `tv_setting`    | Write one setting                                   |
| `tv_config`     | Read config values such as `tv.model.*`             |
| `tv_ssap`       | Raw SSAP request escape hatch                       |
| `tv_luna`       | Internal luna call through the alerts callback      |
| `tv_power`      | Wake-on-LAN on, standby, panel off/on               |

## Notes and limits

- Verified live on a 2024 LG webOS 24 TV: pairing with the unsigned manifest; `tv_status`,
  `tv_info` (`update/getCurrentSWInformation` answers 401 and is reported per source),
  `tv_apps`, `tv_app` (deeplinkingParams), `tv_volume` read, `tv_input` list, `tv_settings`
  read, `tv_setting` (direct call refused, luna bridge accepted, read-back checked),
  `tv_config`, `tv_ssap`, `tv_key`, `tv_pointer` move, `tv_toast`, `tv_screenshot`, `tv_url`
  (browser launch accepted), `tv_close` (apps; browser via EXIT-key fallback), `tv_play`
  launch for Netflix (opened the profile picker, profile lock on) and YouTube (app launched),
  `tv_luna` (alerts accepted), `tv_media` pause accepted, `tv_power` screen_off and screen_on
  (`turnOnScreen` answers 500, panelcontroller fallback turns the screen on), `tv_discover`
  (returns only the LG TV).
- Not yet verified live: a `tv_play` deep link reaching the title page inside the app
  (Netflix stopped at the profile picker, YouTube title playback not confirmed); Prime Video,
  Disney+, Max, Hulu and Apple TV formats; `tv_search` (answered 401 insufficient permissions
  on webOS 24); `tv_text`; `tv_channel`; `tv_volume` and mute changes; `tv_media` effect;
  `tv_input` switching; `tv_launch` with content_id or params; pointer click and scroll;
  `tv_power` on via the tool (Wake-on-LAN worked from an external script) and off; `tv_pair`
  and `tv_forget` from the server.
- Manual live check: `npm run build && node scripts/live-check.mjs` drives the built server
  over stdio and saves screenshots to `/tmp`.
- Deep-link formats: Netflix and YouTube use community-known formats; Prime Video, Disney+
  and Max content targets pass through unverified. Read any app's `deeplinkingParams` with
  `tv_app`.
- `tv_search` uses the TV's universal search endpoint; result shape depends on firmware.
- A TV in standby closes paired connections. Use `tv_power` action `on` (needs a saved MAC)
  or the remote to wake it first.
- Renting or buying is never confirmed by the server: `tv_play` opens a title page at most.
- `tv_screenshot` returns image content only; the server writes no files beyond its config.
  The screenshot URL is fetched only when it is https on the paired TV host, capped at 5 MB.
- The connection is TLS only (`wss://host:3001`). The TV presents a self-signed certificate
  and webOS offers no CA, so the server accepts it without verification: TLS hides the
  stored client key from passive sniffing on the LAN, but the trusted boundary is your local
  network. `tv_pair` refuses hosts outside private, loopback, link-local or `.local`
  addresses.

## Releases (maintainers)

- Push to `main` touching a shipped file publishes a stable version through npm trusted
  publishing (`.github/workflows/ci.yml`), tags `vX.Y.Z` and creates the GitHub Release.
- Beta channels: a `vX.Y.Z-beta.N` tag and `workflow_dispatch` on `main` publish to the
  `beta` dist-tag; non-draft, same-repository, non-Dependabot PRs publish
  `-beta.<run_number>` per push.
- 0.0.1 was the interactive bootstrap publish. Full flow: [RELEASING.md](RELEASING.md).

## License

MIT
