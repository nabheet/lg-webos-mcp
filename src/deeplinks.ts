// Deep-link launch formats for webOS streaming apps.
//
// webOS delivers a "contentId" (or a params.contentTarget) to the app's launch
// handler; getAppInfo(...).deeplinkingParams on the TV shows the
// {"contentTarget":"$CONTENTID"} template for every installed streaming app.
// The exact payload format is app-specific. Formats below come from community
// reports (lgtv2 issue 25, homebridge-webos-tv, clara docs, ConnectSDK) and are
// marked with a note: "known" means reported working on several webOS versions,
// "unverified" means the shape is documented but not confirmed on every set.

export interface DeepLink {
  appId: string;
  contentId?: string;
  params?: Record<string, unknown>;
  note?: string;
}

const APP_ALIASES: Record<string, string[]> = {
  netflix: ["netflix"],
  prime: ["amazon"],
  "prime video": ["amazon"],
  primevideo: ["amazon"],
  amazon: ["amazon"],
  "disney+": ["com.disney.disneyplus-prod"],
  "disney plus": ["com.disney.disneyplus-prod"],
  disneyplus: ["com.disney.disneyplus-prod"],
  hulu: ["hulu"],
  "apple tv": ["com.apple.appletv"],
  appletv: ["com.apple.appletv"],
  "apple music": ["com.apple.applemusic"],
  applemusic: ["com.apple.applemusic"],
  youtube: ["youtube.leanback.v4"],
  "paramount+": ["com.cbs-all-access.webapp.prod"],
  paramount: ["com.cbs-all-access.webapp.prod"],
  pbs: ["org.pbs.otter-ga"],
  max: ["com.wbd.stream", "com.hbo.hbomax", "max"],
  hbo: ["com.hbo.hbomax", "com.wbd.stream"],
  browser: ["com.webos.app.browser"],
  "media player": ["com.webos.app.mediadiscovery"],
  settings: ["com.palm.app.settings"],
  "lg channels": ["com.webos.app.lgchannels"],
};

// Resolves a display name or app id to candidate app ids in launch order.
export function resolveAppIds(nameOrId: string): string[] {
  const trimmed = nameOrId.trim();
  const lower = trimmed.toLowerCase();
  const alias = Object.hasOwn(APP_ALIASES, lower) ? APP_ALIASES[lower] : undefined;
  if (alias) {
    return [...alias];
  }
  if (trimmed.includes(".")) {
    return [trimmed];
  }
  return [trimmed.toLowerCase()];
}

function isUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function netflixContentId(input: string): string {
  if (input.startsWith("m=")) {
    return input;
  }
  let url: string | undefined;
  if (isUrl(input)) {
    url = input;
  } else if (/^\d+$/.test(input)) {
    url = `https://netflix.com/title/${input}`;
  }
  if (!url) {
    return input;
  }
  return url.includes("source_type=") ? `m=${url}` : `m=${url}&source_type=4`;
}

export function buildDeepLink(app: string, contentId: string): DeepLink {
  const appId = resolveAppIds(app)[0] ?? app;
  const input = contentId.trim();

  switch (appId) {
    case "netflix":
      return {
        appId,
        contentId: netflixContentId(input),
        note: "Netflix title id or URL; known format (m=<url>&source_type=4).",
      };
    case "amazon":
      return {
        appId,
        params: {
          contentTarget: isUrl(input)
            ? input
            : `https://www.primevideo.com/detail/${encodeURIComponent(input)}`,
        },
        note: "Prime Video contentTarget URL; unverified on every firmware.",
      };
    case "com.disney.disneyplus-prod":
      return {
        appId,
        params: {
          contentTarget: isUrl(input)
            ? input
            : `https://www.disneyplus.com/video/${encodeURIComponent(input)}`,
        },
        note: "Disney+ contentTarget URL; unverified on every firmware.",
      };
    case "youtube.leanback.v4": {
      const target = isUrl(input)
        ? input
        : /^[\w-]{11}$/.test(input)
          ? `https://www.youtube.com/watch?v=${input}`
          : input;
      return {
        appId,
        params: { contentTarget: target },
        note: "YouTube watch URL or 11-character video id; known format.",
      };
    }
    case "hulu":
    case "com.apple.appletv":
    case "com.apple.applemusic":
    case "com.cbs-all-access.webapp.prod":
    case "com.wbd.stream":
    case "com.hbo.hbomax":
      return {
        appId,
        params: { contentTarget: input },
        note: "contentTarget passed through unchanged; format is app-specific and unverified.",
      };
    default:
      return {
        appId,
        contentId: input,
        note: "raw contentId passed through; the app decides how to interpret it.",
      };
  }
}
