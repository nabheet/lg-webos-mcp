import { describe, expect, it } from "vitest";
import { buildRegisterMessage, MANIFEST, PERMISSIONS } from "../src/manifest.ts";

describe("registration manifest", () => {
  it("is unsigned so firmware does not reject a blacklisted certificate", () => {
    expect("signed" in MANIFEST).toBe(false);
    expect("signatures" in MANIFEST).toBe(false);
  });

  it("keeps the elevated permissions the features rely on", () => {
    for (const permission of [
      "LAUNCH",
      "WRITE_SETTINGS",
      "SEARCH",
      "CONTROL_POWER",
      "CONTROL_MOUSE_AND_KEYBOARD",
      "READ_INSTALLED_APPS",
    ]) {
      expect(PERMISSIONS).toContain(permission);
    }
  });

  it("builds an initial register message with a null client key", () => {
    const message = buildRegisterMessage();
    expect(message.type).toBe("register");
    expect(message.payload["client-key"]).toBeNull();
    expect(message.payload.pairingType).toBe("PROMPT");
  });

  it("sends the stored key on later registrations", () => {
    expect(buildRegisterMessage("abc").payload["client-key"]).toBe("abc");
  });
});
