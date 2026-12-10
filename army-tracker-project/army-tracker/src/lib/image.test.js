import { describe, it, expect, vi, afterEach } from "vitest";
import { compressImage } from "./image.js";

// Minimal stand-ins for the browser APIs compressImage uses. A fake Image
// whose src setter resolves/rejects via onload/onerror lets us drive both
// outcomes without a real decoder; the fake FileReader just echoes back a
// data URL via onload.
function installFakeBrowser({ imageFails = false, canvasThrows = false } = {}) {
  class FakeImage {
    set src(_v) {
      setTimeout(() => (imageFails ? this.onerror?.() : this.onload?.()), 0);
    }
  }
  const fakeCanvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: () => {} }),
    toDataURL: () => {
      if (canvasThrows) throw new Error("tainted canvas");
      return "data:image/jpeg;base64,FAKE";
    },
  };
  class FakeFileReader {
    readAsDataURL() {
      this.result = "data:image/png;base64,STUB";
      setTimeout(() => this.onload?.(), 0);
    }
  }
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("FileReader", FakeFileReader);
  vi.stubGlobal("document", { createElement: () => fakeCanvas });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("compressImage", () => {
  it("rejects when the image fails to decode, with a readable message", async () => {
    installFakeBrowser({ imageFails: true });
    const file = new File(["x"], "broken.png", { type: "image/png" });
    await expect(compressImage(file)).rejects.toThrow("Could not read that image");
  });

  it("rejects when the canvas export throws (instead of hanging)", async () => {
    installFakeBrowser({ canvasThrows: true });
    const file = new File(["x"], "big.png", { type: "image/png" });
    await expect(compressImage(file)).rejects.toThrow();
  });

  it("resolves with a data URL on the happy path", async () => {
    installFakeBrowser();
    const file = new File(["x"], "ok.png", { type: "image/png" });
    await expect(compressImage(file)).resolves.toBe("data:image/jpeg;base64,FAKE");
  });
});