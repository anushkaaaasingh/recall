import { model, Schema } from "mongoose";

const sessionSchema = new Schema(
  {
    // SHA-256 of the cookie token. The raw token is never stored.
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // MongoDB's TTL monitor deletes expired sessions (it runs about once a minute,
    // so lookups also check expiresAt themselves).
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Session = model("Session", sessionSchema);
