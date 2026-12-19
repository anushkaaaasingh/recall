import { describe, expect, it } from "vitest";
import { apiFailureSchema } from "./api";

describe("apiFailureSchema", () => {
  it("parses a documented error envelope", () => {
    const body = {
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Invalid.", fieldErrors: { email: ["Bad."] } },
    };
    expect(apiFailureSchema.parse(body)).toEqual(body);
  });

  it("rejects unknown error codes and success envelopes", () => {
    expect(
      apiFailureSchema.safeParse({ success: false, error: { code: "NOPE", message: "x" } }).success,
    ).toBe(false);
    expect(apiFailureSchema.safeParse({ success: true, data: {} }).success).toBe(false);
  });
});
