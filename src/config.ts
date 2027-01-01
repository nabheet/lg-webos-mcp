import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface TvProfile {
  host: string;
  key: string;
  mac?: string;
  name?: string;
}

export interface ConfigFile {
  default?: string;
  tvs: Record<string, TvProfile>;
}

export interface ResolvedTv {
  name: string;
  host: string;
  key?: string;
  mac?: string;
}

export function dataDir(): string {
  return process.env.LG_WEBOS_MCP_DATA_DIR || join(homedir(), ".config", "lg-webos-mcp");
}

export function configFile(): string {
  return join(dataDir(), "config.json");
}

export function loadConfig(): ConfigFile {
  const file = configFile();
  if (!existsSync(file)) {
    return { tvs: {} };
  }
  let parsed: Partial<ConfigFile>;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ConfigFile>;
  } catch {
    throw new Error(`Config file is not valid JSON: ${file}`);
  }
  return { default: parsed.default, tvs: parsed.tvs ?? {} };
}

export function saveConfig(config: ConfigFile): void {
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  writeFileSync(configFile(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  // mode on write applies only to a new file; enforce it on existing files too
  chmodSync(configFile(), 0o600);
}

export function addTv(name: string, profile: TvProfile): ConfigFile {
  const config = loadConfig();
  // defineProperty keeps a reserved name such as "__proto__" as an own profile key.
  Object.defineProperty(config.tvs, name, {
    value: profile,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  if (!config.default) {
    config.default = name;
  }
  saveConfig(config);
  return config;
}

export function removeTv(name: string): ConfigFile {
  const config = loadConfig();
  delete config.tvs[name];
  if (config.default === name) {
    config.default = Object.keys(config.tvs)[0];
  }
  saveConfig(config);
  return config;
}

export function resolveTv(name?: string): ResolvedTv {
  const envHost = process.env.LG_WEBOS_HOST;
  const envName = process.env.LG_WEBOS_TV || "env";
  if (envHost && (!name || name === envName)) {
    return {
      name: envName,
      host: envHost,
      key: process.env.LG_WEBOS_KEY,
      mac: process.env.LG_WEBOS_MAC,
    };
  }
  const config = loadConfig();
  const names = Object.keys(config.tvs);
  const chosen = name ?? process.env.LG_WEBOS_TV ?? config.default ?? names[0];
  if (!chosen) {
    throw new Error(
      "No TV configured. Run `lg-webos-mcp setup` or set LG_WEBOS_HOST and LG_WEBOS_KEY.",
    );
  }
  const profile = Object.hasOwn(config.tvs, chosen) ? config.tvs[chosen] : undefined;
  if (!profile) {
    const known = names.join(", ") || "none";
    throw new Error(`TV "${chosen}" is not configured. Configured TVs: ${known}.`);
  }
  return { name: chosen, host: profile.host, key: profile.key, mac: profile.mac };
}
