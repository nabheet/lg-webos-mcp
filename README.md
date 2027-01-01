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

- "Tested" means exercised live on a 2024 webOS 24 TV. "Expected" means the SSAP endpoints
  exist per Home Assistant's webOS integration (webOS 2.0 and above) and LG's API docs, but
  were not exercised here.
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

Every tool takes an optional `tv` profile name; without it the default profile is used.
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

- Verified live on a 2024 LG webOS 24 TV at the endpoint level: pairing with the unsigned
  manifest, app list, app info and deeplinking parameters, app launch, foreground app, remote
  keys, pointer move and click, screenshot, power state, settings read, config read, and the
  standby close (`1008 Try Again Later (EWS)`).
- Not yet exercised live: `tv_play` deep links per app, `tv_search`, `tv_setting`, `tv_luna`,
  `tv_volume`, `tv_media`, `tv_input`, `tv_channel`, `tv_text`, `tv_url`, `tv_toast`,
  `tv_power` on, `tv_discover`, `tv_close`. Each is marked in `docs/DESIGN.md`.
- Deep-link formats: Netflix and YouTube use community-known formats; Prime Video, Disney+
  and Max content targets pass through unverified. Read any app's `deeplinkingParams` with
  `tv_app`.
- `tv_search` uses the TV's universal search endpoint; result shape depends on firmware.
- A TV in standby closes paired connections. Use `tv_power` action `on` (needs a saved MAC)
  or the remote to wake it first.
- Renting or buying is never confirmed by the server: `tv_play` opens a title page at most.
- `tv_screenshot` with `save_path` writes the file you name on the machine running the server.

## License

MIT
