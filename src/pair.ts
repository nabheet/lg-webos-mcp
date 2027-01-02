import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { SsapClient, SsapError } from "./ssap.ts";

// Pairing stays on the local network: private, loopback, link-local or .local names only.
export function isLocalAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  const lower = address.toLowerCase();
  return (
    lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")
  );
}

// Resolves the host once and returns the address to connect to, refusing any
// address outside private, loopback, link-local or unique-local ranges. The
// caller connects to the returned address, so DNS cannot rebind the destination.
export async function resolveLocalHost(host: string): Promise<string> {
  const literal = bareHost(host);
  if (isIP(literal) !== 0) {
    if (!isLocalAddress(literal)) {
      throw new SsapError(`Refusing to pair with a non-local address: ${host}`);
    }
    return literal;
  }
  let address: string;
  try {
    ({ address } = await lookup(literal));
  } catch {
    throw new SsapError(`Cannot resolve TV host: ${host}`);
  }
  if (!isLocalAddress(address)) {
    throw new SsapError(`Refusing to pair with a non-local address: ${host}`);
  }
  return address;
}

function bareHost(host: string): string {
  return host
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
}

export interface SystemSettingsInfo {
  deviceName?: string;
  mac?: string;
}

// Pulls the device name and a MAC address out of settings/currentSystemSettings.
export function extractSettingsInfo(res: Record<string, unknown>): SystemSettingsInfo {
  const out: SystemSettingsInfo = {};
  const tvSettings = res.tvSettings as
    | { settings?: { results?: Array<Record<string, unknown>> } }
    | undefined;
  for (const entry of tvSettings?.settings?.results ?? []) {
    const settings = entry.settings as Record<string, unknown> | undefined;
    if (entry.category === "network" && typeof settings?.deviceName === "string") {
      out.deviceName = settings.deviceName;
    }
  }
  const connection = res.connectionInfo as
    | { wifiInfo?: { macAddress?: string }; wiredInfo?: { macAddress?: string } }
    | undefined;
  const wired = connection?.wiredInfo?.macAddress;
  const wifi = connection?.wifiInfo?.macAddress;
  const valid = (value?: string) => (value && value !== "00:00:00:00:00:00" ? value : undefined);
  out.mac = valid(wired) ?? valid(wifi);
  return out;
}

export function isMacAddress(value: string): boolean {
  return /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(value);
}

export interface PairResult {
  key: string;
  address: string;
  deviceName?: string;
  mac?: string;
}

// Pairs with a TV: the TV shows an accept prompt and returns a client key.
export async function pairHost(host: string, timeoutMs = 65_000): Promise<PairResult> {
  // Connect to the validated resolved address, not the hostname.
  const address = await resolveLocalHost(host);
  let key: string | undefined;
  const client = new SsapClient(address, undefined, {
    pairingTimeoutMs: timeoutMs,
    onKey: (value) => {
      key = value;
    },
  });
  await client.connect();
  if (!key) {
    throw new Error("Pairing failed: the TV did not return a client key");
  }
  const result: PairResult = { key, address };
  try {
    const res = await client.request("settings/currentSystemSettings");
    const info = extractSettingsInfo(res);
    if (info.deviceName) {
      result.deviceName = info.deviceName;
    }
    if (info.mac) {
      result.mac = info.mac;
    }
  } catch {
    // Device name and MAC are optional for pairing
  }
  client.close();
  return result;
}
