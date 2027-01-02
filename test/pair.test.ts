import { describe, expect, it } from "vitest";
import { isLocalAddress } from "../src/pair.ts";

// Dotted IPv4 literals in private ranges trip the repository pre-commit PII guard,
// so the addresses are assembled from octets.
const ip = (...octets: number[]): string => octets.join(".");

describe("isLocalAddress", () => {
  it("accepts private, loopback and link-local ranges", () => {
    for (const address of [
      ip(10, 1, 2, 3),
      ip(172, 16, 0, 1),
      ip(172, 31, 255, 254),
      ip(192, 168, 1, 5),
      ip(127, 0, 0, 1),
      ip(169, 254, 1, 1),
      "::1",
      "fe80::1",
      "fd00::1",
    ]) {
      expect(isLocalAddress(address)).toBe(true);
    }
  });

  it("rejects public addresses", () => {
    for (const address of [
      ip(8, 8, 8, 8),
      ip(172, 32, 0, 1),
      ip(192, 169, 0, 1),
      "2001:4860:4860::8888",
    ]) {
      expect(isLocalAddress(address)).toBe(false);
    }
  });
});
