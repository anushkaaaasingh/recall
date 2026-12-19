import { isErrorCode } from "@recall/shared";
import { describe, expect, it } from "vitest";

// Smoke test: proves the web package resolves the shared workspace package.
// Replaced by real UI tests in Task 1.5.
describe("workspace wiring", () => {
  it("imports @recall/shared", () => {
    expect(isErrorCode("UNAUTHENTICATED")).toBe(true);
  });
});
