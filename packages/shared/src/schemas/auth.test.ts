import { describe, expect, it } from "vitest";
import { toFieldErrors } from "../validation";
import {
  loginSchema,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  publicUserSchema,
  signupSchema,
} from "./auth";

const valid = { name: "Ada Lovelace", email: "ada@example.com", password: "correct horse battery" };

describe("signupSchema", () => {
  it("accepts valid input", () => {
    expect(signupSchema.parse(valid)).toEqual(valid);
  });

  it("normalises email case and surrounding whitespace", () => {
    const parsed = signupSchema.parse({ ...valid, email: "  Ada@Example.COM " });
    expect(parsed.email).toBe("ada@example.com");
  });

  it("trims the name but not the password", () => {
    const parsed = signupSchema.parse({ ...valid, name: "  Ada  ", password: " padded secret " });
    expect(parsed.name).toBe("Ada");
    expect(parsed.password).toBe(" padded secret ");
  });

  it.each(["not-an-email", "a@", "@b.com", ""])("rejects invalid email %j", (email) => {
    const result = signupSchema.safeParse({ ...valid, email });
    expect(result.success).toBe(false);
    if (!result.success) expect(toFieldErrors(result.error)).toHaveProperty("email");
  });

  it("rejects an email longer than 254 characters", () => {
    const email = `${"a".repeat(250)}@x.io`;
    expect(signupSchema.safeParse({ ...valid, email }).success).toBe(false);
  });

  it("enforces password length bounds", () => {
    const at = (n: number) => signupSchema.safeParse({ ...valid, password: "x".repeat(n) }).success;
    expect(at(PASSWORD_MIN_LENGTH - 1)).toBe(false);
    expect(at(PASSWORD_MIN_LENGTH)).toBe(true);
    expect(at(PASSWORD_MAX_LENGTH)).toBe(true);
    expect(at(PASSWORD_MAX_LENGTH + 1)).toBe(false);
  });

  it("rejects a blank or overlong name", () => {
    expect(signupSchema.safeParse({ ...valid, name: "   " }).success).toBe(false);
    expect(
      signupSchema.safeParse({ ...valid, name: "n".repeat(NAME_MAX_LENGTH + 1) }).success,
    ).toBe(false);
  });

  it("rejects missing fields with a message per field", () => {
    const result = signupSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(Object.keys(toFieldErrors(result.error)).sort()).toEqual([
        "email",
        "name",
        "password",
      ]);
    }
  });

  it("rejects unknown keys so clients cannot smuggle fields", () => {
    expect(signupSchema.safeParse({ ...valid, passwordHash: "x" }).success).toBe(false);
  });
});

describe("loginSchema", () => {
  it("accepts a short password so policy changes never lock users out", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(true);
  });

  it("rejects an empty or overlong password", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
    const long = "x".repeat(PASSWORD_MAX_LENGTH + 1);
    expect(loginSchema.safeParse({ email: "a@b.co", password: long }).success).toBe(false);
  });

  it("normalises email", () => {
    expect(loginSchema.parse({ email: " A@B.CO", password: "p" }).email).toBe("a@b.co");
  });
});

describe("publicUserSchema", () => {
  const user = {
    id: "u1",
    name: "Ada",
    email: "ada@example.com",
    createdAt: "2026-12-19T05:00:00.000Z",
  };

  it("accepts the public shape", () => {
    expect(publicUserSchema.parse(user)).toEqual(user);
  });

  it("rejects any extra field such as passwordHash", () => {
    expect(publicUserSchema.safeParse({ ...user, passwordHash: "$argon2id$…" }).success).toBe(
      false,
    );
  });
});
