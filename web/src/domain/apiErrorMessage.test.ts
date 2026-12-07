import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { friendlyError } from "./apiErrorMessage";

describe("friendlyError", () => {
  it("names the failed action in the title", () => {
    const e = new ApiError("/projects/expand", 400, "project has too many cells (max 100000)");
    expect(friendlyError(e, "expand").title).toContain("expandir");
    expect(friendlyError(e, "generate").title).toContain("gerar");
  });

  it("translates a recognized server message and keeps the raw text as detail", () => {
    const e = new ApiError("/projects/generate", 400, "project has too many cells (max 100000)");
    const friendly = friendlyError(e, "generate");
    expect(friendly.advice).toContain("células demais");
    // The diagnostic text must survive translation, not be replaced by it.
    expect(friendly.detail).toContain("too many cells");
    expect(friendly.detail).toContain("400");
  });

  it("treats a network failure as its own case, not a generic error", () => {
    const e = new ApiError("/projects/generate", undefined, "Failed to fetch");
    const friendly = friendlyError(e, "generate");
    expect(friendly.title).toContain("conexão");
    expect(friendly.retryable).toBe(true);
  });

  it("offers no retry for a validation error, but does for a generation failure", () => {
    // 400: the request itself is wrong, so repeating it verbatim fails the same way.
    const invalid = new ApiError("/projects/generate", 400, "project has too many cells (max 100000)");
    expect(friendlyError(invalid, "generate").retryable).toBe(false);
    // 422: this seed produced an unsatisfiable map; another attempt can differ.
    const unprocessable = new ApiError(
      "/projects/generate",
      422,
      "generation failed: cell {2,-1} (biome 3) is adjacent to incompatible neighbor {3,-1} (biome 1)",
    );
    expect(friendlyError(unprocessable, "generate").retryable).toBe(true);
  });

  it("passes through a message already written for the user", () => {
    const e = new Error('"mapa.json" não contém um JSON válido.');
    const friendly = friendlyError(e, "open");
    expect(friendly.advice).toContain("não contém um JSON válido");
    expect(friendly.detail).toBe("");
  });

  it("falls back to a generic sentence for an unmapped message, still keeping the detail", () => {
    const e = new ApiError("/projects/generate", 500, "something nobody mapped");
    const friendly = friendlyError(e, "generate");
    expect(friendly.advice).not.toBe("");
    expect(friendly.detail).toContain("something nobody mapped");
    expect(friendly.retryable).toBe(true);
  });
});
