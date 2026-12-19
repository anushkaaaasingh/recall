import type { PublicUser } from "@recall/shared";
import { model, Schema, type InferSchemaType, type Types } from "mongoose";

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Normalised (trimmed, lower-cased) by the shared schema before it gets here.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Excluded from queries unless explicitly selected with "+passwordHash".
    passwordHash: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

export type UserRecord = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };

export const User = model("User", userSchema);

/** The only way a user leaves the API: an explicit allow-list of fields. */
export function toPublicUser(
  user: Pick<UserRecord, "_id" | "name" | "email" | "createdAt">,
): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };
}
