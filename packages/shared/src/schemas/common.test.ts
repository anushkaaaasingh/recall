import { describe, expect, it } from "vitest";
import { objectIdSchema } from "./common";

describe("objectIdSchema", () => {
  it("accepts 24 hex characters and lower-cases them", () => {
    expect(objectIdSchema.parse("507F1F77BCF86CD799439011")).toBe("507f1f77bcf86cd799439011");
  });

  it.each(["", "123", "507f1f77bcf86cd79943901z", "507f1f77bcf86cd7994390111"])(
    "rejects %j",
    (value) => {
      expect(objectIdSchema.safeParse(value).success).toBe(false);
    },
  );
});
