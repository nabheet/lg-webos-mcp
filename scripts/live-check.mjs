#!/usr/bin/env node
// Manual live check: drives the built MCP server over stdio against the TV in the
// default profile (or LG_WEBOS_HOST env override). Run with the TV awake:
//   npm run build && node scripts/live-check.mjs [--save-dir DIR]
// Screenshots are written to the save directory (default /tmp) for manual review.
// Every call is a read or a harmless action; the script does not power the TV off.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const saveDirArg = process.argv.indexOf("--save-dir");
const saveDir = saveDirArg >= 0 ? process.argv[saveDirArg + 1] : "/tmp";

const transport = new StdioClientTransport({ command: "node", args: ["dist/cli.js"] });
const client = new Client({ name: "live-check", version: "0.0.1" });
await client.connect(transport);

const tools = await client.listTools();
console.log(`tools: ${tools.tools.length}`);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarize(result) {
  if (result.isError) {
    return { error: (result.content?.[0]?.text ?? "error").slice(0, 200) };
  }
  const parts = [];
  for (const block of result.content ?? []) {
    if (block.type === "image") {
      parts.push({ image: block.mimeType, bytes: Math.floor((block.data.length * 3) / 4) });
    } else if (block.type === "text") {
      const text = block.text ?? "";
      parts.push(text.length > 300 ? `${text.slice(0, 300)}...` : text.replace(/\s+/g, " "));
    }
  }
  return parts.length === 1 && typeof parts[0] === "string" ? parts[0] : parts;
}

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  console.log(`\n## ${name} ${JSON.stringify(args)}`);
  const summary = summarize(result);
  console.log(
    typeof summary === "string"
      ? summary.replace(/\s+/g, " ").slice(0, 500)
      : JSON.stringify(summary),
  );
  return result;
}

async function shot(label) {
  const result = await client.callTool({ name: "tv_screenshot", arguments: {} });
  const image = result.content?.find((block) => block.type === "image");
  if (!image) {
    console.log(`\n## screenshot ${label}: no image`);
    return;
  }
  const file = join(saveDir, `live-${label}.jpg`);
  writeFileSync(file, Buffer.from(image.data, "base64"));
  console.log(`\n## screenshot ${label}: saved ${file}`);
}

await call("tv_status");
await call("tv_info");
await call("tv_list");
await call("tv_discover", { timeout_ms: 2000 });
await call("tv_apps");
await call("tv_app", { app: "netflix" });
await call("tv_volume");
await call("tv_input");
await call("tv_settings", { category: "picture" });
await call("tv_config", { names: ["tv.model.supportLAN", "tv.model.TVBrandName"] });
await call("tv_ssap", { uri: "com.webos.applicationManager/getForegroundAppInfo" });
await call("tv_key", { key: "HOME" });
await sleep(1000);
await call("tv_pointer", { action: "move", dx: 5, dy: 5 });
await call("tv_toast", { message: "lg-webos-mcp live check" });
await shot("home");

await call("tv_url", { url: "https://example.com" });
await sleep(4000);
await shot("url");
await call("tv_close");
await sleep(1000);

await call("tv_play", { app: "netflix", content_id: "80100172" });
await sleep(6000);
await call("tv_status");
await shot("netflix");
await call("tv_close", { app: "netflix" });
await sleep(1500);

await call("tv_play", { app: "youtube", content_id: "dQw4w9WgXcQ" });
await sleep(5000);
await call("tv_status");
await call("tv_close", { app: "youtube" });
await sleep(1500);

await call("tv_search", { query: "Dune" });
await call("tv_settings", { category: "option", keys: ["audioGuidance"] });
await call("tv_setting", { category: "option", key: "audioGuidance", value: "off" });
await call("tv_settings", { category: "option", keys: ["audioGuidance"] });
await call("tv_luna", {
  uri: "com.webos.service.config/getConfigs",
  params: { configNames: ["tv.model.supportLAN"] },
});
await call("tv_media", { action: "pause" });
await call("tv_key", { key: "HOME" });
await call("tv_power", { action: "screen_off" });
await sleep(2000);
await call("tv_power", { action: "screen_on" });
await sleep(1000);
await call("tv_key", { key: "HOME" });

await client.close();
console.log("\nlive check done");
