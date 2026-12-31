import { describe, it, expect } from "vitest";
import { detectPlatform, isStandalone } from "./install.js";

const ua = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

describe("detectPlatform", () => {
  it("spots iPhone, Android and desktop browsers", () => {
    expect(detectPlatform({ userAgent: ua.iphone }, false)).toBe("ios");
    expect(detectPlatform({ userAgent: ua.android }, false)).toBe("android");
    expect(detectPlatform({ userAgent: ua.windows }, false)).toBe("desktop");
    expect(detectPlatform({ userAgent: ua.mac, maxTouchPoints: 0 }, false)).toBe("desktop");
  });
  it("treats an iPad posing as a Mac as iOS", () => {
    expect(detectPlatform({ userAgent: ua.mac, maxTouchPoints: 5 }, false)).toBe("ios");
  });
  it("reports the Capacitor app as native whatever the user agent", () => {
    expect(detectPlatform({ userAgent: ua.android }, true)).toBe("native");
  });
});

describe("isStandalone", () => {
  it("reads iOS's navigator.standalone and the display-mode media query", () => {
    expect(isStandalone({ navigator: { standalone: true } })).toBe(true);
    expect(isStandalone({ navigator: {}, matchMedia: () => ({ matches: true }) })).toBe(true);
    expect(isStandalone({ navigator: {}, matchMedia: () => ({ matches: false }) })).toBe(false);
  });
});
