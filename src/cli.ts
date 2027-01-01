#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { addTv, configFile, loadConfig, removeTv } from "./config.ts";
import { discoverTvs } from "./discover.ts";
import { isMacAddress, pairHost } from "./pair.ts";
import { createServer } from "./server.ts";
import { errorMessage, SsapError } from "./ssap.ts";
import { TvService } from "./tv.ts";
import { VERSION } from "./version.ts";

const HELP = `lg-webos-mcp ${VERSION}

Usage:
  lg-webos-mcp                  Start the MCP server over stdio (default)
  lg-webos-mcp serve            Start the MCP server over stdio
  lg-webos-mcp setup [--host IP] [--name NAME] [--mac MAC]
                                Find or pair a TV, accept the prompt on the TV, save the profile
  lg-webos-mcp tvs              List saved TV profiles
  lg-webos-mcp remove NAME      Remove a saved TV profile
  lg-webos-mcp status [NAME]    Print power, app and audio status
  lg-webos-mcp --version        Print the version
  lg-webos-mcp --help           Show this help

Environment:
  LG_WEBOS_HOST        Use this TV host instead of a saved profile
  LG_WEBOS_KEY         Client key for LG_WEBOS_HOST
  LG_WEBOS_MAC         MAC address for Wake-on-LAN
  LG_WEBOS_TV          Saved TV profile name to use by default
  LG_WEBOS_MCP_DATA_DIR  Config directory (default ~/.config/lg-webos-mcp)
`;

interface Parsed {
  command: string;
  flags: Map<string, string>;
  rest: string[];
}

function parseArgs(argv: string[]): Parsed {
  const flags = new Map<string, string>();
  const rest: string[] = [];
  let command = "";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg.startsWith("--")) {
      const body = arg.slice(2);
      const eq = body.indexOf("=");
      if (eq >= 0) {
        flags.set(body.slice(0, eq), body.slice(eq + 1));
      } else {
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags.set(body, next);
          index += 1;
        } else {
          flags.set(body, "");
        }
      }
    } else if (!command) {
      command = arg;
    } else {
      rest.push(arg);
    }
  }
  return { command: command || "serve", flags, rest };
}

async function runSetup(flags: Map<string, string>): Promise<void> {
  let host = flags.get("host")?.trim() ?? "";
  const name = flags.get("name")?.trim();
  const mac = flags.get("mac")?.trim();
  if (mac && !isMacAddress(mac)) {
    throw new Error(`Invalid MAC address: ${mac}`);
  }
  if (!host) {
    process.stderr.write("Searching for TVs on the local network...\n");
    const found = await discoverTvs();
    if (found.length === 0) {
      throw new Error("No TV answered the network search. Pass --host <ip-or-hostname>.");
    }
    if (found.length > 1) {
      const hosts = found.map((entry) => entry.host).join(", ");
      throw new Error(`Found several devices (${hosts}). Pass --host <ip-or-hostname>.`);
    }
    host = found[0]?.host ?? "";
  }
  process.stderr.write(`Pairing with ${host}. Accept the permission prompt on the TV.\n`);
  const result = await pairHost(host);
  const label = name || result.deviceName || result.address;
  addTv(label, {
    host: result.address,
    key: result.key,
    mac: mac ?? result.mac,
    name: result.deviceName,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        paired: label,
        host: result.address,
        device: result.deviceName ?? null,
        mac: mac ?? result.mac ?? null,
        config: configFile(),
      },
      null,
      2,
    )}\n`,
  );
}

async function runStatus(name?: string): Promise<void> {
  const service = new TvService();
  const { client, profile } = service.get(name);
  try {
    const out = {
      tv: profile.name,
      host: profile.host,
      power: await client
        .request("com.webos.service.tvpower/power/getPowerState")
        .catch((error: unknown) => ({ error: errorMessage(error) })),
      app: await client
        .request("com.webos.applicationManager/getForegroundAppInfo")
        .catch((error: unknown) => ({ error: errorMessage(error) })),
      audio: await client
        .request("audio/getStatus")
        .catch((error: unknown) => ({ error: errorMessage(error) })),
    };
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } finally {
    service.closeAll();
  }
}

function runTvs(): void {
  const config = loadConfig();
  const names = Object.keys(config.tvs);
  if (names.length === 0) {
    process.stdout.write("No TVs configured. Run `lg-webos-mcp setup`.\n");
    return;
  }
  for (const name of names) {
    const profile = config.tvs[name];
    const mark = config.default === name ? "*" : " ";
    process.stdout.write(
      `${mark} ${name}: ${profile.host}${profile.mac ? ` mac ${profile.mac}` : ""}\n`,
    );
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { command, flags, rest } = parseArgs(argv);
  if (command === "--help" || command === "-h" || command === "help" || flags.has("help")) {
    process.stdout.write(HELP);
    return;
  }
  if (
    command === "--version" ||
    command === "-v" ||
    command === "version" ||
    flags.has("version")
  ) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (command === "setup") {
    await runSetup(flags);
    return;
  }
  if (command === "tvs") {
    runTvs();
    return;
  }
  if (command === "remove") {
    const name = rest[0];
    if (!name) {
      throw new Error("Usage: lg-webos-mcp remove NAME");
    }
    const config = removeTv(name);
    process.stdout.write(
      `Removed ${name}. Remaining: ${Object.keys(config.tvs).join(", ") || "none"}\n`,
    );
    return;
  }
  if (command === "status") {
    await runStatus(rest[0]);
    return;
  }
  if (command === "serve") {
    const server = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }
  throw new SsapError(`Unknown command: ${command}\n\n${HELP}`);
}

// Run only when executed as the entry point (node dist/cli.js or the npm bin
// shim, which symlinks to this file); importing main() has no side effect.
function isEntryPoint(): boolean {
  const arg = process.argv[1];
  if (!arg) {
    return false;
  }
  try {
    return realpathSync(arg) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  });
}
