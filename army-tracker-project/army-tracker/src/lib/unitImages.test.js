import { describe, it, expect } from "vitest";
import { sanitizeUnitName, decodeDataUrl, buildImageEntries } from "./unitImages.js";

const jpeg = (payload) => `data:image/jpeg;base64,${payload}`;

describe("sanitizeUnitName", () => {
  it("strips path-breaking characters but keeps spaces", () => {
    expect(sanitizeUnitName('Intercessor/ Squad: "Alpha" <B>')).toBe("Intercessor Squad Alpha B");
  });

  it("collapses whitespace and trims", () => {
    expect(sanitizeUnitName("  Bolt   Throwers\t")).toBe("Bolt Throwers");
  });

  it("falls back to a safe name when nothing is left", () => {
    expect(sanitizeUnitName("///")).toBe("unit");
    expect(sanitizeUnitName(null)).toBe("unit");
  });
});

describe("decodeDataUrl", () => {
  it("returns the extension and decoded bytes of a data URL", () => {
    // "abc" base64-encodes to "YWJj"
    const decoded = decodeDataUrl("data:image/jpeg;base64,YWJj");
    expect(decoded.ext).toBe("jpeg");
    expect(Array.from(decoded.bytes)).toEqual([97, 98, 99]);
  });

  it("returns null for anything that isn't a data URL", () => {
    expect(decodeDataUrl("https://example.com/a.jpg")).toBeNull();
    expect(decodeDataUrl(null)).toBeNull();
  });
});

describe("buildImageEntries", () => {
  const catalog = [
    { id: "a", name: "Assault Squad" },
    { id: "b", name: "Bike Squad" },
    { id: "c", name: "Terminators" },
  ];

  it("names each file from the unit's display name with a _preview suffix", () => {
    const entries = buildImageEntries(catalog, new Map([["a", jpeg("QUJD")]]));
    expect(entries.map((e) => e.name)).toEqual(["Assault Squad_preview.jpeg"]);
  });

  it("deduplicates when two units share the same image (first name wins)", () => {
    const shared = jpeg("QUJD");
    const entries = buildImageEntries(catalog, new Map([["a", shared], ["b", shared]]));
    expect(entries.map((e) => e.name)).toEqual(["Assault Squad_preview.jpeg"]);
  });

  it("disambiguates names that collide after sanitising", () => {
    const colliding = [
      { id: "x", name: "Squad / Alpha" },
      { id: "y", name: "Squad : Alpha" },
    ];
    const out = buildImageEntries(colliding, new Map([["x", jpeg("QUJD")], ["y", jpeg("REVG")]]));
    expect(out.map((e) => e.name).sort()).toEqual(["Squad Alpha (2)_preview.jpeg", "Squad Alpha_preview.jpeg"]);
  });

  it("sorts entries by file name", () => {
    const entries = buildImageEntries(catalog, new Map([
      ["c", jpeg("REVG")],
      ["a", jpeg("QUJD")],
    ]));
    expect(entries.map((e) => e.name)).toEqual(["Assault Squad_preview.jpeg", "Terminators_preview.jpeg"]);
  });

  it("skips units with no photo, unknown ids and unparsable values", () => {
    const entries = buildImageEntries(catalog, new Map([
      ["a", jpeg("QUJD")],
      ["c", "https://example.com/x.jpg"],
      ["zzz", jpeg("REVG")],
    ]));
    expect(entries.map((e) => e.name)).toEqual(["Assault Squad_preview.jpeg"]);
  });
});