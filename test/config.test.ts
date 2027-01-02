import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addTv, loadConfig, removeTv, resolveTv } from "../src/config.ts";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lg-webos-mcp-"));
  process.env.LG_WEBOS_MCP_DATA_DIR = dir;
  delete process.env.LG_WEBOS_HOST;
  delete process.env.LG_WEBOS_KEY;
  delete process.env.LG_WEBOS_MAC;
  delete process.env.LG_WEBOS_TV;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.LG_WEBOS_MCP_DATA_DIR;
});

describe("config", () => {
  it("returns an empty config when no file exists", () => {
    expect(loadConfig()).toEqual({ tvs: {} });
  });

  it("stores a TV and makes the first one the default", () => {
    addTv("living-room", { host: "192.0.2.10", key: "k1" });
    addTv("bedroom", { host: "192.0.2.11", key: "k2" });
    const config = loadConfig();
    expect(config.default).toBe("living-room");
    expect(Object.keys(config.tvs)).toEqual(["living-room", "bedroom"]);
  });

  it("resolves the default TV, a named TV, and env overrides", () => {
    addTv("living-room", { host: "192.0.2.10", key: "k1", mac: "AA:BB:CC:DD:EE:FF" });
    expect(resolveTv().host).toBe("192.0.2.10");
    expect(resolveTv().mac).toBe("AA:BB:CC:DD:EE:FF");

    process.env.LG_WEBOS_HOST = "192.0.2.5";
    process.env.LG_WEBOS_KEY = "env-key";
    expect(resolveTv()).toEqual({ name: "env", host: "192.0.2.5", key: "env-key", mac: undefined });
    expect(resolveTv("living-room").host).toBe("192.0.2.10");
  });

  it("removes a TV and moves the default", () => {
    addTv("living-room", { host: "192.0.2.10", key: "k1" });
    addTv("bedroom", { host: "192.0.2.11", key: "k2" });
    const config = removeTv("living-room");
    expect(config.default).toBe("bedroom");
    expect(Object.keys(config.tvs)).toEqual(["bedroom"]);
  });

  it("throws a clear error when no TV is configured", () => {
    expect(() => resolveTv()).toThrow(/No TV configured/);
  });

  it("keeps a reserved profile name as an own key", () => {
    addTv("__proto__", { host: "192.0.2.10", key: "k1" });
    const config = loadConfig();
    expect(Object.hasOwn(config.tvs, "__proto__")).toBe(true);
    expect(Object.keys(config.tvs)).toEqual(["__proto__"]);
  });
});
