import { writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { addTv, loadConfig, removeTv, resolveTv } from "./config.ts";
import { buildDeepLink, resolveAppIds } from "./deeplinks.ts";
import { discoverTvs } from "./discover.ts";
import { extractSettingsInfo, pairHost } from "./pair.ts";
import { errorMessage, fetchTvImage } from "./ssap.ts";
import { TvService } from "./tv.ts";
import { VERSION } from "./version.ts";
import { wakeOnLan } from "./wol.ts";

const READ: ToolAnnotations = { readOnlyHint: true };
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true };

const tvParam = z.string().optional().describe("Configured TV name; defaults to the default TV");
const payloadParam = z.record(z.string(), z.unknown()).optional();

const DEFAULT_SETTING_KEYS: Record<string, string[]> = {
  picture: ["pictureMode", "contrast", "brightness", "backlight", "color", "tint", "sharpness"],
  sound: ["soundMode", "soundOutput", "soundOutputDigital"],
  option: ["audioGuidance", "quickStartMode"],
  network: ["deviceName"],
};

const MEDIA_ACTIONS: Record<string, string> = {
  play: "media.controls/play",
  pause: "media.controls/pause",
  stop: "media.controls/stop",
  rewind: "media.controls/rewind",
  fast_forward: "media.controls/fastForward",
};

const BUTTON_HELP =
  "webOS key names: BACK, ENTER, EXIT, HOME, UP, DOWN, LEFT, RIGHT, RED, GREEN, YELLOW, BLUE, " +
  "0-9, INFO, GUIDE, MENU, PLAY, PAUSE, STOP, REWIND, FASTFORWARD, CHANNELUP, CHANNELDOWN, " +
  "VOLUMEUP, VOLUMEDOWN, MUTE";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isToolResult(value: unknown): value is CallToolResult {
  return (
    typeof value === "object" && value !== null && Array.isArray((value as CallToolResult).content)
  );
}

async function run(handler: () => Promise<unknown> | unknown): Promise<CallToolResult> {
  try {
    const value = await handler();
    if (isToolResult(value)) {
      return value;
    }
    return {
      content: [
        { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) },
      ],
    };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
  }
}

async function attempt(fn: () => Promise<Record<string, unknown>>): Promise<unknown> {
  try {
    return await fn();
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export function createServer(service = new TvService()): McpServer {
  const server = new McpServer({ name: "lg-webos-mcp", version: VERSION });

  // --- Status and discovery -------------------------------------------------

  server.registerTool(
    "tv_status",
    {
      title: "TV status",
      description: "Report power state, foreground app, audio status and sound output of the TV.",
      inputSchema: { tv: tvParam },
      annotations: READ,
    },
    ({ tv }) =>
      run(async () => {
        const { client, profile } = service.get(tv);
        return {
          tv: profile.name,
          host: profile.host,
          power: await attempt(() =>
            client.request("com.webos.service.tvpower/power/getPowerState"),
          ),
          app: await attempt(() =>
            client.request("com.webos.applicationManager/getForegroundAppInfo"),
          ),
          audio: await attempt(() => client.request("audio/getStatus")),
          soundOutput: await attempt(() =>
            client.request("com.webos.service.apiadapter/audio/getSoundOutput"),
          ),
        };
      }),
  );

  server.registerTool(
    "tv_info",
    {
      title: "TV information",
      description: "Device information: system info, software version and network device name.",
      inputSchema: { tv: tvParam },
      annotations: READ,
    },
    ({ tv }) =>
      run(async () => {
        const { client, profile } = service.get(tv);
        return {
          tv: profile.name,
          host: profile.host,
          system: await attempt(() => client.request("system/getSystemInfo")),
          software: await attempt(() =>
            client.request("com.webos.service.update/getCurrentSWInformation"),
          ),
          network: await attempt(() =>
            client.request("settings/getSystemSettings", {
              category: "network",
              keys: ["deviceName"],
            }),
          ),
        };
      }),
  );

  server.registerTool(
    "tv_list",
    {
      title: "List configured TVs",
      description: "List the TV profiles saved in the local configuration and the default TV.",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      run(() => {
        const config = loadConfig();
        return {
          default: config.default ?? null,
          tvs: Object.entries(config.tvs).map(([name, profile]) => ({
            name,
            host: profile.host,
            mac: profile.mac ?? null,
            device: profile.name ?? null,
          })),
        };
      }),
  );

  server.registerTool(
    "tv_discover",
    {
      title: "Discover TVs",
      description: "Find LG webOS TVs on the local network with an SSDP search.",
      inputSchema: { timeout_ms: z.number().int().min(500).max(10_000).optional() },
      annotations: READ,
    },
    ({ timeout_ms }) => run(() => discoverTvs(timeout_ms)),
  );

  server.registerTool(
    "tv_pair",
    {
      title: "Pair a TV",
      description:
        "Pair with a TV at a host or IP address. The TV shows a permission prompt; accept it, " +
        "then the client key is stored under the given (or detected) name.",
      inputSchema: {
        host: z
          .string()
          .regex(/^[A-Za-z0-9.:-]+$/, "host must be an IP address or hostname")
          .describe("TV IP address or hostname"),
        name: z.string().optional().describe("Profile name; defaults to the TV device name"),
        mac: z.string().optional().describe("MAC address for Wake-on-LAN"),
      },
      annotations: WRITE,
    },
    ({ host, name, mac }) =>
      run(async () => {
        const result = await pairHost(host);
        const label = name?.trim() || result.deviceName || host;
        addTv(label, {
          host,
          key: result.key,
          mac: mac ?? result.mac,
          name: result.deviceName,
        });
        return {
          paired: label,
          host,
          device: result.deviceName ?? null,
          mac: mac ?? result.mac ?? null,
        };
      }),
  );

  server.registerTool(
    "tv_forget",
    {
      title: "Remove a TV profile",
      description: "Remove a saved TV profile from the local configuration.",
      inputSchema: { name: z.string().describe("Profile name") },
      annotations: WRITE,
    },
    ({ name }) =>
      run(() => {
        const config = removeTv(name);
        return { removed: name, remaining: Object.keys(config.tvs) };
      }),
  );

  // --- Apps and content -----------------------------------------------------

  server.registerTool(
    "tv_apps",
    {
      title: "List apps",
      description:
        "List installed apps. By default the home launcher apps (launch points); set all to " +
        "true for every installed app including hidden system apps.",
      inputSchema: { tv: tvParam, all: z.boolean().optional() },
      annotations: READ,
    },
    ({ tv, all }) =>
      run(async () => {
        const { client, profile } = service.get(tv);
        const res = all
          ? await client.request("com.webos.applicationManager/listApps")
          : await client.request("com.webos.applicationManager/listLaunchPoints");
        const list = (res[all ? "apps" : "launchPoints"] ?? []) as Array<Record<string, unknown>>;
        return {
          tv: profile.name,
          apps: list
            .filter((app) => typeof app.id === "string")
            .map((app) => ({
              id: app.id,
              title: app.title ?? app.id,
              version: app.version ?? null,
              removable: app.removable ?? null,
              hidden: app.hidden ?? null,
            })),
        };
      }),
  );

  server.registerTool(
    "tv_app",
    {
      title: "App details",
      description:
        "Show details for one app, including its deeplinking parameters and install folder.",
      inputSchema: { tv: tvParam, app: z.string().describe("App id or display name") },
      annotations: READ,
    },
    ({ tv, app }) =>
      run(async () => {
        const { client } = service.get(tv);
        const errors: string[] = [];
        for (const id of resolveAppIds(app)) {
          try {
            const res = await client.request("com.webos.applicationManager/getAppInfo", { id });
            const info = (res.appInfo ?? res) as Record<string, unknown>;
            return {
              id,
              title: info.title ?? null,
              version: info.version ?? null,
              type: info.type ?? null,
              vendor: info.vendor ?? null,
              deeplinkingParams: info.deeplinkingParams ?? null,
              folderPath: info.folderPath ?? null,
              raw: info,
            };
          } catch (error) {
            errors.push(`${id}: ${errorMessage(error)}`);
          }
        }
        throw new Error(`App "${app}" not found. ${errors.join("; ")}`);
      }),
  );

  server.registerTool(
    "tv_launch",
    {
      title: "Launch an app",
      description:
        "Launch an app by id or display name (netflix, youtube, prime, hulu, ...). " +
        "content_id and params are passed to the app's deep-link handler.",
      inputSchema: {
        tv: tvParam,
        app: z.string().describe("App id or display name"),
        content_id: z.string().optional().describe("Deep-link contentId handed to the app"),
        params: payloadParam.describe("Launch params object handed to the app"),
      },
      annotations: WRITE,
    },
    ({ tv, app, content_id, params }) =>
      run(async () => {
        const { client } = service.get(tv);
        const errors: string[] = [];
        for (const id of resolveAppIds(app)) {
          const payload: Record<string, unknown> = { id };
          if (content_id) {
            payload.contentId = content_id;
          }
          if (params) {
            payload.params = params;
          }
          try {
            const response = await client.request("system.launcher/launch", payload);
            return { launched: id, response };
          } catch (error) {
            errors.push(`${id}: ${errorMessage(error)}`);
          }
        }
        throw new Error(`Could not launch "${app}". ${errors.join("; ")}`);
      }),
  );

  server.registerTool(
    "tv_play",
    {
      title: "Play a title by deep link",
      description:
        "Open a title inside a streaming app with the app's deep-link format. Give the app " +
        "(netflix, prime, disney+, youtube, hulu, apple tv, max, ...) and a title id or URL. " +
        "Known formats: Netflix id/URL, YouTube id/URL; others pass contentTarget through.",
      inputSchema: {
        tv: tvParam,
        app: z.string().describe("App id or display name"),
        content_id: z.string().describe("Title id or URL in the app's format"),
      },
      annotations: WRITE,
    },
    ({ tv, app, content_id }) =>
      run(async () => {
        const link = buildDeepLink(app, content_id);
        const { client } = service.get(tv);
        const payload: Record<string, unknown> = { id: link.appId };
        if (link.params) {
          payload.params = link.params;
        }
        if (link.contentId) {
          payload.contentId = link.contentId;
        }
        const response = await client.request("system.launcher/launch", payload);
        return { ...link, response };
      }),
  );

  server.registerTool(
    "tv_close",
    {
      title: "Close an app",
      description: "Close an app by id or name; closes the foreground app when app is omitted.",
      inputSchema: { tv: tvParam, app: z.string().optional() },
      annotations: WRITE,
    },
    ({ tv, app }) =>
      run(async () => {
        const { client } = service.get(tv);
        let id: string | undefined;
        if (app) {
          id = resolveAppIds(app)[0];
        } else {
          const info = await client.request("com.webos.applicationManager/getForegroundAppInfo");
          id = typeof info.appId === "string" ? info.appId : undefined;
        }
        if (!id) {
          throw new Error("No app is in the foreground");
        }
        try {
          return { closed: id, response: await client.request("system.launcher/close", { id }) };
        } catch (error) {
          // Fallback paths close the app that is in front, so only use them when the
          // requested app is the foreground app.
          const info = await client.request("com.webos.applicationManager/getForegroundAppInfo");
          if (info.appId !== id) {
            throw new Error(
              `Close failed for ${id}: ${errorMessage(error)} (foreground app is ${String(
                info.appId,
              )})`,
            );
          }
          // The built-in browser refuses launcher close with 403; webapp/closeWebApp
          // closes the web app in front instead.
          try {
            const response = await client.request("webapp/closeWebApp", {});
            return { closed: id, method: "webapp/closeWebApp", response };
          } catch (webError) {
            // The browser app also refuses webapp/closeWebApp (403); its EXIT key closes it.
            if (id === "com.webos.app.browser") {
              await client.pressButton("EXIT");
              return {
                closed: id,
                method: "EXIT key",
                note: `launcher close: ${errorMessage(error)}; web app close: ${errorMessage(
                  webError,
                )}`,
              };
            }
            throw new Error(
              `Close failed for ${id}: ${errorMessage(error)}; web app close: ${errorMessage(
                webError,
              )}`,
            );
          }
        }
      }),
  );

  server.registerTool(
    "tv_search",
    {
      title: "Search across apps",
      description:
        "Run the TV's universal content search for a title and return the raw results. " +
        "Result shape depends on firmware; on the webOS 24 test TV the endpoint answered " +
        "401 insufficient permissions. Use tv_launch or tv_play to open a title.",
      inputSchema: { tv: tvParam, query: z.string().min(1) },
      annotations: READ,
    },
    ({ tv, query }) =>
      run(async () => {
        const { client, profile } = service.get(tv);
        try {
          const res = await client.request("com.webos.universalsearch/search", { key: query });
          return { tv: profile.name, query, result: res };
        } catch (error) {
          throw new Error(
            `Universal search failed: ${errorMessage(error)}. Use tv_launch or tv_play instead.`,
          );
        }
      }),
  );

  // --- Remote and input -----------------------------------------------------

  server.registerTool(
    "tv_key",
    {
      title: "Press remote keys",
      description: `Press one or more remote keys in order. ${BUTTON_HELP}`,
      inputSchema: {
        tv: tvParam,
        key: z.string().optional().describe("Single key name"),
        keys: z.array(z.string()).optional().describe("List of key names"),
        repeat: z.number().int().min(1).max(20).optional().describe("Presses per key"),
      },
      annotations: WRITE,
    },
    ({ tv, key, keys, repeat }) =>
      run(async () => {
        const list = [...(key ? [key] : []), ...(keys ?? [])];
        if (list.length === 0) {
          throw new Error("Provide key or keys");
        }
        const times = repeat ?? 1;
        const { client } = service.get(tv);
        for (const name of list) {
          for (let index = 0; index < times; index += 1) {
            await client.pressButton(name);
          }
        }
        return { sent: list, repeat: times };
      }),
  );

  server.registerTool(
    "tv_pointer",
    {
      title: "Move or click the pointer",
      description:
        "Magic Remote pointer. Coordinates are relative screen pixels on the TV output " +
        "(a 4K TV is 3840x2160; the pointer starts at the centre). action click moves by " +
        "dx/dy first when given, then clicks.",
      inputSchema: {
        tv: tvParam,
        action: z.enum(["move", "click", "scroll"]),
        dx: z.number().int().optional(),
        dy: z.number().int().optional(),
      },
      annotations: WRITE,
    },
    ({ tv, action, dx, dy }) =>
      run(async () => {
        const { client } = service.get(tv);
        await client.pointer(action, dx ?? 0, dy ?? 0);
        return { action, dx: dx ?? 0, dy: dy ?? 0 };
      }),
  );

  server.registerTool(
    "tv_text",
    {
      title: "Type text",
      description:
        "Enter text into the focused field with the TV input method, send the enter key, or " +
        "delete characters.",
      inputSchema: {
        tv: tvParam,
        action: z.enum(["insert", "enter", "delete"]),
        text: z.string().optional().describe("Text for action insert"),
        replace: z.boolean().optional().describe("Replace the field contents on insert"),
        count: z.number().int().min(1).max(200).optional().describe("Characters to delete"),
      },
      annotations: WRITE,
    },
    ({ tv, action, text, replace, count }) =>
      run(async () => {
        const { client } = service.get(tv);
        if (action === "insert") {
          if (text === undefined) {
            throw new Error("text is required for action insert");
          }
          return client.insertText(text, replace ?? false);
        }
        if (action === "delete") {
          return client.deleteCharacters(count ?? 1);
        }
        return client.enterKey();
      }),
  );

  server.registerTool(
    "tv_url",
    {
      title: "Open a URL in the TV browser",
      description: "Open a web address in the TV's web browser.",
      inputSchema: {
        tv: tvParam,
        url: z
          .string()
          .url()
          .refine(
            (value) => /^https?:\/\//i.test(value),
            "url must start with http:// or https://",
          ),
      },
      annotations: WRITE,
    },
    ({ tv, url }) =>
      run(async () => {
        const { client } = service.get(tv);
        return { url, response: await client.request("system.launcher/open", { target: url }) };
      }),
  );

  server.registerTool(
    "tv_toast",
    {
      title: "Show a message on the TV",
      description: "Show a short notification toast on the TV screen.",
      inputSchema: { tv: tvParam, message: z.string().min(1).max(200) },
      annotations: WRITE,
    },
    ({ tv, message }) =>
      run(async () => {
        const { client } = service.get(tv);
        return client.request("system.notifications/createToast", { message });
      }),
  );

  server.registerTool(
    "tv_screenshot",
    {
      title: "Capture the screen",
      description:
        "Capture the current TV screen as a 960x540 JPEG and return it as image content. " +
        "DRM-protected video may render black; app interfaces render normally.",
      inputSchema: {
        tv: tvParam,
        save_path: z
          .string()
          .optional()
          .describe("Optional absolute file path on this machine to also write"),
      },
      annotations: WRITE,
    },
    ({ tv, save_path }) =>
      run(async () => {
        const { client } = service.get(tv);
        const res = await client.request("tv/executeOneShot");
        const uri = typeof res.imageUri === "string" ? res.imageUri : "";
        if (!uri) {
          throw new Error("TV did not return a screenshot URL");
        }
        const data = await fetchTvImage(uri, client.host);
        if (save_path) {
          if (!isAbsolute(save_path)) {
            throw new Error("save_path must be an absolute path");
          }
          writeFileSync(save_path, data);
        }
        return {
          content: [
            { type: "image", data: data.toString("base64"), mimeType: "image/jpeg" },
            {
              type: "text",
              text: save_path
                ? `960x540 JPEG screenshot saved to ${save_path}`
                : "960x540 JPEG screenshot",
            },
          ],
        } satisfies CallToolResult;
      }),
  );

  // --- Audio, media, inputs, channels ---------------------------------------

  server.registerTool(
    "tv_volume",
    {
      title: "Read or change volume",
      description:
        "With no change arguments, report audio status. Otherwise set the level (0-100), set " +
        "mute, or step the volume up/down, then report the resulting status.",
      inputSchema: {
        tv: tvParam,
        volume: z.number().int().min(0).max(100).optional(),
        mute: z.boolean().optional(),
        step: z.enum(["up", "down"]).optional(),
        repeat: z.number().int().min(1).max(20).optional(),
      },
      annotations: WRITE,
    },
    ({ tv, volume, mute, step, repeat }) =>
      run(async () => {
        const { client } = service.get(tv);
        if (volume !== undefined) {
          await client.request("audio/setVolume", { volume });
        }
        if (mute !== undefined) {
          await client.request("audio/setMute", { mute });
        }
        if (step) {
          const uri = step === "up" ? "audio/volumeUp" : "audio/volumeDown";
          const times = repeat ?? 1;
          for (let index = 0; index < times; index += 1) {
            await client.request(uri);
          }
        }
        return client.request("audio/getStatus");
      }),
  );

  server.registerTool(
    "tv_media",
    {
      title: "Media transport control",
      description: "Send play, pause, stop, rewind or fast_forward to the current media session.",
      inputSchema: {
        tv: tvParam,
        action: z.enum(["play", "pause", "stop", "rewind", "fast_forward"]),
      },
      annotations: WRITE,
    },
    ({ tv, action }) =>
      run(async () => {
        const { client } = service.get(tv);
        return client.request(MEDIA_ACTIONS[action] ?? "", {});
      }),
  );

  server.registerTool(
    "tv_input",
    {
      title: "List or switch inputs",
      description:
        "With no input, list external inputs (HDMI, antenna, ...). With input, switch to the " +
        'input by id or label (hdmi1, "HDMI 2", ...).',
      inputSchema: { tv: tvParam, input: z.string().optional() },
      annotations: WRITE,
    },
    ({ tv, input }) =>
      run(async () => {
        const { client } = service.get(tv);
        const res = await client.request("tv/getExternalInputList");
        const inputs = (res.devices ?? res.inputs ?? []) as Array<Record<string, unknown>>;
        const summary = inputs.map((entry) => ({
          id: entry.id,
          label: entry.label,
          appId: entry.appId,
          connected: entry.connected,
        }));
        if (!input) {
          return { inputs: summary };
        }
        const wanted = input.trim().toLowerCase();
        const match = inputs.find(
          (entry) =>
            String(entry.id ?? "").toLowerCase() === wanted ||
            String(entry.appId ?? "").toLowerCase() === wanted ||
            String(entry.label ?? "").toLowerCase() === wanted,
        );
        const inputId = match?.appId ?? match?.id ?? input;
        return {
          switched: inputId,
          response: await client.request("tv/switchInput", { inputId }),
        };
      }),
  );

  server.registerTool(
    "tv_channel",
    {
      title: "Channel control",
      description: "Change the Live TV channel: up, down, or set by channel id.",
      inputSchema: {
        tv: tvParam,
        action: z.enum(["up", "down", "set"]),
        channel: z.string().optional().describe("Channel id for action set"),
      },
      annotations: WRITE,
    },
    ({ tv, action, channel }) =>
      run(async () => {
        const { client } = service.get(tv);
        if (action === "up") {
          return client.request("tv/channelUp");
        }
        if (action === "down") {
          return client.request("tv/channelDown");
        }
        if (!channel) {
          throw new Error("channel is required for action set");
        }
        return client.request("tv/openChannel", { channelId: channel });
      }),
  );

  // --- Settings and raw access ----------------------------------------------

  server.registerTool(
    "tv_settings",
    {
      title: "Read system settings",
      description:
        "Read system settings. Without category, returns settings/currentSystemSettings. With " +
        "category, reads the given keys (sensible defaults exist for picture, sound, option, " +
        "network).",
      inputSchema: {
        tv: tvParam,
        category: z.string().optional(),
        keys: z.array(z.string()).optional(),
      },
      annotations: READ,
    },
    ({ tv, category, keys }) =>
      run(async () => {
        const { client } = service.get(tv);
        if (!category) {
          return client.request("settings/currentSystemSettings");
        }
        const chosen = keys ?? DEFAULT_SETTING_KEYS[category];
        if (!chosen || chosen.length === 0) {
          throw new Error(`Provide keys for category "${category}"`);
        }
        return client.request("settings/getSystemSettings", { category, keys: chosen });
      }),
  );

  server.registerTool(
    "tv_setting",
    {
      title: "Change one setting",
      description:
        "Write one system settings key (category + key + value). Tries the direct settings call " +
        "first and falls back to the luna settingsservice path when the firmware refuses it. " +
        "Read the value back with tv_settings to confirm.",
      inputSchema: {
        tv: tvParam,
        category: z.string(),
        key: z.string(),
        value: z.union([z.string(), z.number(), z.boolean()]),
      },
      annotations: WRITE,
    },
    ({ tv, category, key, value }) =>
      run(async () => {
        const { client } = service.get(tv);
        const settings = { [key]: value };
        try {
          const response = await client.request("settings/setSystemSettings", {
            category,
            settings,
          });
          return { method: "direct", response };
        } catch (directError) {
          // Fall back to the luna bridge only when the direct call was refused;
          // a timeout or transport error is not a refusal.
          if (
            !/insufficient|denied|not supported|not allowed|403|401/i.test(
              errorMessage(directError),
            )
          ) {
            throw directError;
          }
          try {
            const response = await client.luna("com.webos.settingsservice/setSystemSettings", {
              category,
              settings,
            });
            return {
              method: "luna-bridge",
              note: "The alert bridge has no return data; read the value back with tv_settings.",
              response,
            };
          } catch (bridgeError) {
            throw new Error(
              `Direct set failed (${errorMessage(directError)}); bridge failed (${errorMessage(
                bridgeError,
              )})`,
            );
          }
        }
      }),
  );

  server.registerTool(
    "tv_config",
    {
      title: "Read TV config values",
      description:
        "Read config/getConfigs values (default tv.model.*) such as panel resolution or model " +
        "capabilities.",
      inputSchema: { tv: tvParam, names: z.array(z.string()).optional() },
      annotations: READ,
    },
    ({ tv, names }) =>
      run(async () => {
        const { client } = service.get(tv);
        return client.request("config/getConfigs", { configNames: names ?? ["tv.model.*"] });
      }),
  );

  server.registerTool(
    "tv_ssap",
    {
      title: "Raw SSAP request",
      description:
        "Escape hatch: send any SSAP request uri (for example com.webos.applicationManager/" +
        "listLaunchPoints) with a payload object and return the response payload. The uri " +
        "is not validated; a raw write can change any TV state the TV allows.",
      inputSchema: {
        tv: tvParam,
        uri: z.string().min(1).describe("SSAP uri, with or without the ssap:// prefix"),
        payload: payloadParam,
      },
      annotations: DESTRUCTIVE,
    },
    ({ tv, uri, payload }) =>
      run(async () => {
        const { client } = service.get(tv);
        return client.request(uri, payload ?? {});
      }),
  );

  server.registerTool(
    "tv_luna",
    {
      title: "Call an internal luna service",
      description:
        "Call a luna:// service that SSAP does not expose, through the alerts API callback " +
        "(fire-and-forget: the TV returns no result payload). The uri is not validated; a " +
        "luna write can change TV state or remove apps.",
      inputSchema: {
        tv: tvParam,
        uri: z
          .string()
          .min(1)
          .describe("luna service and method, e.g. com.webos.service.config/getConfigs"),
        params: payloadParam,
      },
      annotations: DESTRUCTIVE,
    },
    ({ tv, uri, params }) =>
      run(async () => {
        const { client } = service.get(tv);
        return {
          sent: true,
          uri,
          response: await client.luna(uri, params ?? {}),
          note: "The alert bridge has no return data.",
        };
      }),
  );

  // --- Power ----------------------------------------------------------------

  server.registerTool(
    "tv_power",
    {
      title: "Power and screen control",
      description:
        "action on wakes the TV with Wake-on-LAN (a saved MAC address is required) and waits " +
        "for it; off enters standby; screen_off and screen_on turn only the panel on or off.",
      inputSchema: { tv: tvParam, action: z.enum(["on", "off", "screen_off", "screen_on"]) },
      annotations: DESTRUCTIVE,
    },
    ({ tv, action }) =>
      run(async () => {
        if (action === "on") {
          const profile = resolveTv(tv);
          if (!profile.mac) {
            throw new Error(
              "No MAC address saved for this TV. Re-run setup with --mac or set LG_WEBOS_MAC.",
            );
          }
          const wake = await wakeOnLan(profile.mac, profile.host);
          let state: unknown = null;
          let active = false;
          // Bounded wait: at most 25 s total, request time inside the remaining time.
          const deadline = Date.now() + 25_000;
          while (Date.now() < deadline && !active) {
            await sleep(Math.min(1000, deadline - Date.now()));
            const remaining = Math.max(500, deadline - Date.now());
            try {
              const res = await service
                .get(tv)
                .client.request("com.webos.service.tvpower/power/getPowerState", {}, remaining);
              state = res;
              active = String(res.state ?? "").toLowerCase() === "active";
            } catch {
              // TV not answering yet while waking
            }
          }
          if (!active) {
            throw new Error(
              `TV did not report Active within 25 s after Wake-on-LAN: ${JSON.stringify(state)}`,
            );
          }
          return { wake, state };
        }
        const { client } = service.get(tv);
        if (action === "off") {
          return client.request("system/turnOff");
        }
        if (action === "screen_off") {
          return client.request("com.webos.service.tvpower/power/turnOffScreen");
        }
        try {
          return await client.request("com.webos.service.tvpower/power/turnOnScreen");
        } catch (error) {
          // turnOnScreen answers 500 on the reference TV; the panel controller
          // endpoint turns the panel back on.
          const response = await client.request(
            "com.webos.service.panelcontroller/setScreenOnOff",
            {
              OnOff: true,
            },
          );
          return { method: "panelcontroller", response, fallbackFrom: errorMessage(error) };
        }
      }),
  );

  return server;
}

export { errorMessage, extractSettingsInfo };
