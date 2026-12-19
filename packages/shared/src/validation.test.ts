import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toFieldErrors } from "./validation";

describe("toFieldErrors", () => {
  it("groups messages by dotted path and uses '_' for root issues", () => {
    const schema = z.object({ a: z.object({ b: z.string() }) }).refine(() => false, "Root issue.");
    const nested = schema.safeParse({ a: { b: 1 } });
    expect(nested.success).toBe(false);
    if (!nested.success) expect(toFieldErrors(nested.error)).toHaveProperty(["a.b"]);

    const root = schema.safeParse({ a: { b: "ok" } });
    expect(root.success).toBe(false);
    if (!root.success) expect(toFieldErrors(root.error)).toEqual({ _: ["Root issue."] });
  });
});
