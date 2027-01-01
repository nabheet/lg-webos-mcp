import { describe, expect, it } from "vitest";
import { buildDeepLink, resolveAppIds } from "../src/deeplinks.ts";

describe("resolveAppIds", () => {
  it("maps display names to app ids", () => {
    expect(resolveAppIds("Netflix")).toEqual(["netflix"]);
    expect(resolveAppIds("prime")).toEqual(["amazon"]);
    expect(resolveAppIds("Disney+")).toEqual(["com.disney.disneyplus-prod"]);
    expect(resolveAppIds("Apple Music")).toEqual(["com.apple.applemusic"]);
  });

  it("keeps app ids that contain a dot", () => {
    expect(resolveAppIds("com.apple.appletv")).toEqual(["com.apple.appletv"]);
  });

  it("passes unknown names through lowercased", () => {
    expect(resolveAppIds("MyApp")).toEqual(["myapp"]);
  });

  it("does not treat inherited object keys as aliases", () => {
    expect(resolveAppIds("constructor")).toEqual(["constructor"]);
    expect(resolveAppIds("__proto__")).toEqual(["__proto__"]);
  });
});

describe("buildDeepLink", () => {
  it("builds a Netflix contentId from a numeric id", () => {
    const link = buildDeepLink("netflix", "80100172");
    expect(link.appId).toBe("netflix");
    expect(link.contentId).toBe("m=https://netflix.com/title/80100172&source_type=4");
  });

  it("builds a Netflix contentId from a URL", () => {
    const link = buildDeepLink("netflix", "https://www.netflix.com/watch/80100172");
    expect(link.contentId).toBe("m=https://www.netflix.com/watch/80100172&source_type=4");
  });

  it("passes a prefixed Netflix contentId through", () => {
    const raw = "m=https://netflix.com/title/1&source_type=4";
    expect(buildDeepLink("netflix", raw).contentId).toBe(raw);
  });

  it("builds a Prime Video contentTarget URL", () => {
    expect(buildDeepLink("prime", "B0ABCDEF12").params).toEqual({
      contentTarget: "https://www.primevideo.com/detail/B0ABCDEF12",
    });
    expect(buildDeepLink("amazon", "https://www.primevideo.com/detail/B0ABCDEF12").params).toEqual({
      contentTarget: "https://www.primevideo.com/detail/B0ABCDEF12",
    });
  });

  it("builds a YouTube watch URL from an 11-character id", () => {
    expect(buildDeepLink("youtube", "dQw4w9WgXcQ").params).toEqual({
      contentTarget: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
  });

  it("uses contentId for unknown apps", () => {
    const link = buildDeepLink("com.example.app", "abc123");
    expect(link.appId).toBe("com.example.app");
    expect(link.contentId).toBe("abc123");
    expect(link.params).toBeUndefined();
  });
});
