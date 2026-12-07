import { describe, expect, it } from "vitest";
import {
  defaultEnvironmentSettings,
  dialCategory,
} from "./settings";

describe("dialCategory", () => {
  it("keeps the centred bands for an ordinary dial", () => {
    expect(dialCategory(0.2)).toBe(0);
    expect(dialCategory(0.5)).toBe(1);
    expect(dialCategory(0.8)).toBe(2);
  });

  it("shows the 'off' label only at exactly 0 when the low label means off", () => {
    // At 0.1 the rivers dial still draws some: it must not read "Nenhum".
    expect(dialCategory(0, true)).toBe(0);
    expect(dialCategory(0.05, true)).toBe(1);
    expect(dialCategory(0.1, true)).toBe(1);
    expect(dialCategory(0.8, true)).toBe(2);
  });
});

describe("temperature", () => {
  it("starts at the middle, the temperate recipe", () => {
    expect(defaultEnvironmentSettings().temperature).toBe(0.5);
  });
});
