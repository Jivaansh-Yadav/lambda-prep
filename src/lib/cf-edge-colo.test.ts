import { describe, expect, it } from "vitest";
import {
  extractColoFromCfRay,
  extractEdgeColo,
  formatEdgeLocation,
  getCityForColo,
  normalizeColoCode,
} from "./cf-edge-colo";

describe("cf-edge-colo", () => {
  it("extracts trailing 3-letter IATA codes from CF-Ray headers", () => {
    expect(extractColoFromCfRay("8f3a1c2d4e5f6789-BOM")).toBe("BOM");
    expect(extractColoFromCfRay("9a1b2c3d-del")).toBe("DEL");
    expect(extractColoFromCfRay("  12345-sin  ")).toBe("SIN");
    expect(extractColoFromCfRay("12345-TOOLONG")).toBeNull();
    expect(extractColoFromCfRay("12345")).toBeNull();
    expect(extractColoFromCfRay(null)).toBeNull();
  });

  it("prefers X-Lambda-Edge-Colo and falls back to CF-Ray", () => {
    expect(
      extractEdgeColo(
        new Headers({
          "X-Lambda-Edge-Colo": "maa",
          "CF-Ray": "8f3a1c2d4e5f6789-BOM",
        }),
      ),
    ).toBe("MAA");
    expect(extractEdgeColo(new Headers({ "CF-Ray": "8f3a1c2d4e5f6789-BLR" }))).toBe("BLR");
    expect(extractEdgeColo(new Headers({ "X-Lambda-Edge-Colo": "invalid" }))).toBeNull();
    expect(extractEdgeColo(null)).toBeNull();
  });

  it("normalizes codes and formats known and unknown edge cities cleanly", () => {
    expect(normalizeColoCode(" ccu ")).toBe("CCU");
    expect(normalizeColoCode("12")).toBeNull();
    expect(getCityForColo("BOM")).toBe("Mumbai");
    expect(getCityForColo("DEL")).toBe("New Delhi");
    expect(formatEdgeLocation("HYD")).toEqual({
      code: "HYD",
      city: "Hyderabad",
      label: "Hyderabad (HYD)",
    });
    expect(formatEdgeLocation("ZZZ")).toEqual({
      code: "ZZZ",
      city: null,
      label: "ZZZ",
    });
    expect(formatEdgeLocation(null)).toBeNull();
  });
});
