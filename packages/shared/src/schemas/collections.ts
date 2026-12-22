import { z } from "zod";

export const COLLECTION_NAME_MAX_LENGTH = 80;
export const COLLECTION_DESCRIPTION_MAX_LENGTH = 500;
/** Keeps the unpaginated collection list bounded. */
export const COLLECTIONS_PER_USER_MAX = 500;

const nameSchema = z
  .string({ error: "Name is required." })
  .trim()
  .min(1, "Name is required.")
  .max(
    COLLECTION_NAME_MAX_LENGTH,
    `Name must be at most ${String(COLLECTION_NAME_MAX_LENGTH)} characters.`,
  );

const collectionDescriptionSchema = z
  .string()
  .trim()
  .max(
    COLLECTION_DESCRIPTION_MAX_LENGTH,
    `Description must be at most ${String(COLLECTION_DESCRIPTION_MAX_LENGTH)} characters.`,
  );

const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colour must be a hex value like #3366ff.")
  .transform((value) => value.toLowerCase());

export const createCollectionSchema = z.strictObject({
  name: nameSchema,
  description: collectionDescriptionSchema.optional(),
  color: colorSchema.optional(),
});
export type CreateCollectionInput = z.infer<typeof createCollectionSchema>;

export const updateCollectionSchema = z
  .strictObject({
    name: nameSchema.optional(),
    /** `null` clears the value. */
    description: collectionDescriptionSchema.nullable().optional(),
    color: colorSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");
export type UpdateCollectionInput = z.infer<typeof updateCollectionSchema>;

export const collectionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  color: z.string().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type PublicCollection = z.infer<typeof collectionSchema>;

/** A collection plus how many of the user's documents are in it (list and detail responses). */
export const collectionWithCountSchema = collectionSchema.extend({
  documentCount: z.number().int().nonnegative(),
});
export type CollectionWithCount = z.infer<typeof collectionWithCountSchema>;
