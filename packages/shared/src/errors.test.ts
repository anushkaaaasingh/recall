import { describe, expect, it } from "vitest";
import { ERROR_CODES, isErrorCode } from "./errors";

describe("isErrorCode", () => {
  it("accepts every documented code", () => {
    for (const code of ERROR_CODES) expect(isErrorCode(code)).toBe(true);
  });

  it("rejects unknown values", () => {
    expect(isErrorCode("SOMETHING_ELSE")).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
    expect(isErrorCode(42)).toBe(false);
  });
});
