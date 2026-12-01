// tests/unit/r2Paths.test.ts
import { describe, expect, it } from "@jest/globals";
import {
  getManagedR2Key,
  getReferencedR2Key,
  isManagedR2Key
} from "@utils/r2Paths";

const origin = "https://assets.example.com";
const prefix = "e2e/uploads/run-id/";

describe("Managed R2 object paths", () => {
  it("should recognize an existing application image and an isolated test image", () => {
    expect(
      getManagedR2Key(
        `${origin}/uploads/menu_image_20261129_000000.png`,
        origin,
        "uploads/"
      )
    ).toBe("uploads/menu_image_20261129_000000.png");
    expect(getManagedR2Key(`${origin}/${prefix}test.png`, origin, prefix)).toBe(
      `${prefix}test.png`
    );
  });

  it.each([
    "uploads/prod.png",
    "e2e/uploads/other-run/test.png",
    "e2e/uploads/run-id-backup/test.png",
    "e2e/uploads/run-id/",
    "e2e/uploads/run-id/../other.png",
    "e2e/uploads/run-id/a%2fb.png",
    "e2e/uploads/run-id//a.png"
  ])("should reject keys outside the exact managed prefix: %s", (key) => {
    expect(isManagedR2Key(key, prefix)).toBe(false);
  });

  it.each([
    `https://assets.example.com.evil.test/${prefix}a.png`,
    `https://user@assets.example.com/${prefix}a.png`,
    `${origin}/${prefix}a.png?key=value`,
    `${origin}/${prefix}a.png#fragment`,
    `${origin}/${prefix}a/../b.png`,
    `${origin}/uploads/prod.png`,
    `http://assets.example.com/${prefix}a.png`
  ])("should reject unsafe delete URL %s", (url) => {
    expect(getManagedR2Key(url, origin, prefix)).toBeNull();
  });

  it("should preserve active references containing cache-busting parameters", () => {
    expect(
      getReferencedR2Key(`${origin}/${prefix}a.png?v=2`, origin, prefix)
    ).toBe(`${prefix}a.png`);
    expect(
      getReferencedR2Key(
        `https://external.example.com/${prefix}a.png`,
        origin,
        prefix
      )
    ).toBeNull();
  });

  it("should never identify an E2E object as an application upload", () => {
    expect(isManagedR2Key(`${prefix}test.png`, "uploads/")).toBe(false);
  });
});
