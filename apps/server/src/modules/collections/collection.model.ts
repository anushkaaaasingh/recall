import type { PublicCollection } from "@recall/shared";
import { model, Schema, type InferSchemaType, type Types } from "mongoose";

/** Case-insensitive comparison for names ("Papers" and "papers" are the same collection). */
export const NAME_COLLATION = { locale: "en", strength: 2 } as const;

const collectionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, trim: true },
    description: { type: String },
    color: { type: String },
  },
  { timestamps: true },
);

collectionSchema.index({ userId: 1, name: 1 }, { unique: true, collation: NAME_COLLATION });

export type CollectionRecord = InferSchemaType<typeof collectionSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const CollectionModel = model("Collection", collectionSchema);

export function toPublicCollection(collection: CollectionRecord): PublicCollection {
  return {
    id: collection._id.toString(),
    name: collection.name,
    ...(collection.description ? { description: collection.description } : {}),
    ...(collection.color ? { color: collection.color } : {}),
    createdAt: collection.createdAt.toISOString(),
    updatedAt: collection.updatedAt.toISOString(),
  };
}
