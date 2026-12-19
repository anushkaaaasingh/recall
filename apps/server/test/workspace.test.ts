import { isErrorCode } from "@recall/shared";
import { describe, expect, it } from "vitest";

// Smoke test: proves the server package resolves the shared workspace package.
// Replaced by real API tests in Task 1.3.
describe("workspace wiring", () => {
  it("imports @recall/shared", () => {
    expect(isErrorCode("NOT_FOUND")).toBe(true);
  });
});
