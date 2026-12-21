import { describe, expect, it } from "vitest";
import { createCollectionSchema, updateCollectionSchema } from "./collections";

describe("createCollectionSchema", () => {
  it("trims the name and lower-cases the colour", () => {
    expect(createCollectionSchema.parse({ name: "  Papers ", color: "#AABBCC" })).toEqual({
      name: "Papers",
      color: "#aabbcc",
    });
  });

  it.each([
    { name: "" },
    { name: "x".repeat(81) },
    { name: "a", color: "red" },
    { name: "a", x: 1 },
  ])("rejects %j", (input) => {
    expect(createCollectionSchema.safeParse(input).success).toBe(false);
  });
});

describe("updateCollectionSchema", () => {
  it("requires a field and allows clearing optional values", () => {
    expect(updateCollectionSchema.safeParse({}).success).toBe(false);
    expect(updateCollectionSchema.parse({ color: null, description: null })).toEqual({
      color: null,
      description: null,
    });
  });
});
