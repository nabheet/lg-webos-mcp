# Tools

Every TV-control tool accepts an optional `tv` argument naming a saved TV profile; omit it to
use the default profile. The profile tools `tv_list`, `tv_discover`, `tv_pair` and `tv_forget`
take no `tv` argument. Results are JSON text unless noted; errors come back with
`isError: true`.

## Status and discovery

- `tv_status`: power state, foreground app, audio status, sound output.
- `tv_info`: system info, software info, network device name.
- `tv_list`: saved profiles and the default profile.
- `tv_discover`: `timeout_ms?`; SSDP search, keeps answers whose SERVER header names webOS so
  other LAN media devices are not reported.
- `tv_pair`: `host` (resolved once; refused unless it resolves to a private, loopback,
  link-local or unique-local address; the connection goes to that resolved address), `name?`,
  `mac?`; prompts on the TV, stores the client key and profile.
- `tv_forget`: `name`; removes a saved profile.

## Apps and content

- `tv_apps`: `all?`; launch points by default, `all: true` lists every installed app.
- `tv_app`: `app`; app info including `deeplinkingParams`.
- `tv_launch`: `app`, `content_id?`, `params?`; launches by app id or display name.
- `tv_play`: `app`, `content_id`; deep-link launch using the app's content format; needs
  webOS 4.0 or newer.
- `tv_close`: `app?`; closes the named app or the foreground app. The built-in browser
  refuses launcher close; the tool presses the EXIT key for it when it is the foreground
  app.
- `tv_search`: `query`; universal search, returns the raw result payload; answered 401
  insufficient permissions on the webOS 24 test TV.

### `tv_play` content formats

- `netflix`: numeric id, `netflix.com` URL or `m=...`; sent as
  `contentId: m=<url>&source_type=4`.
- `youtube`: 11-character id or URL; sent as `params.contentTarget: <watch URL>`.
- `amazon` (Prime Video): ASIN or URL; sent as
  `params.contentTarget: https://www.primevideo.com/detail/<id>`.
- `disney+`: id or URL; sent as `params.contentTarget: https://www.disneyplus.com/video/<id>`.
- `hulu`, `apple tv`, `apple music`, `max`, `paramount+`: URL or raw target; sent as
  `params.contentTarget: <value>`.
- anything else: any string; sent as `contentId: <value>`.

Netflix and YouTube formats are community-known. The Prime Video, Disney+ and Max URL shapes
are community-reported and unverified on every firmware. Read the app's own template with
`tv_app` (`deeplinkingParams`).

## Remote and input

- `tv_key`: `key?`, `keys?`, `repeat?`. Key names: BACK, ENTER, EXIT, HOME, UP, DOWN, LEFT,
  RIGHT, digits, PLAY, PAUSE, STOP, CHANNELUP, CHANNELDOWN, VOLUMEUP, VOLUMEDOWN, MUTE.
- `tv_pointer`: `action` (move, click, scroll), `dx?`, `dy?`. Relative TV-output pixels; a
  4K panel is 3840x2160.
- `tv_text`: `action` (insert, enter, delete), `text?`, `replace?`, `count?`. Uses the TV
  input method service.
- `tv_url`: `url` (http or https); opens the TV browser at the address.
- `tv_toast`: `message`; on-screen notification.

## Capture

- `tv_screenshot`: no arguments beyond `tv`; returns image content (960x540 JPEG). The server
  writes no file. The screenshot URL is fetched only when it is https on the paired TV host,
  capped at 5 MB.

## Audio, media, inputs, channels

- `tv_volume`: `volume?`, `mute?`, `step?` (up, down), `repeat?`; reports audio status after
  any change.
- `tv_media`: `action` (play, pause, stop, rewind, fast_forward).
- `tv_input`: `input?`; no input lists external inputs, with input switches by id, app id or
  label.
- `tv_channel`: `action` (up, down, set), `channel?`; Live TV channel control.

## Settings and raw access

- `tv_settings`: `category?`, `keys?`. No category returns `currentSystemSettings`; default
  keys exist for picture, sound, option and network.
- `tv_setting`: `category`, `key`, `value`. Direct settings call; when the TV refuses it
  (401/403), falls back to the luna settingsservice bridge. Read back to confirm.
- `tv_config`: `names?`; `config/getConfigs`, default `tv.model.*`.
- `tv_ssap`: `uri`, `payload?`; any SSAP request, not validated (destructive annotation).
- `tv_luna`: `uri`, `params?`; internal luna call through the alerts callback, no return
  data, not validated (destructive annotation).

## Power

- `tv_power`: `action` (on, off, screen_off, screen_on). `on` sends Wake-on-LAN and waits up
  to 25 seconds for the TV, failing if the TV never reports Active. `screen_off` and
  `screen_on` need webOS 4.0 or newer; when `turnOnScreen` answers an error, screen_on falls
  back to the panel controller endpoint.
