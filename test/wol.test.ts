import { describe, expect, it } from "vitest";
import { magicPacket } from "../src/wol.ts";

describe("magicPacket", () => {
  it("builds a 102-byte packet with the MAC repeated 16 times", () => {
    const packet = magicPacket("00:1a:2b:3c:4d:5e");
    expect(packet.length).toBe(102);
    expect(packet.subarray(0, 6)).toEqual(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]));
    expect(packet.subarray(6, 12)).toEqual(Buffer.from([0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]));
    expect(packet.subarray(96, 102)).toEqual(Buffer.from([0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e]));
  });

  it("accepts dash-separated MAC addresses", () => {
    expect(magicPacket("00-1A-2B-3C-4D-5E").length).toBe(102);
  });

  it("rejects malformed MAC addresses", () => {
    expect(() => magicPacket("00:1a:2b:3c:4d")).toThrow(/Invalid MAC address/);
    expect(() => magicPacket("zz:1a:2b:3c:4d:5e")).toThrow(/Invalid MAC address/);
  });
});
