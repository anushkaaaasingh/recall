import {
  collectionWithCountSchema,
  documentDetailSchema,
  documentSummarySchema,
  paginatedSchema,
  type CollectionWithCount,
  type CreateCollectionInput,
  type CreateNoteInput,
  type CreateUrlDocumentInput,
  type DocumentDetail,
  type DocumentStatus,
  type ListDocumentsQuery,
  type UpdateCollectionInput,
  type UpdateDocumentInput,
  type UploadPdfFields,
} from "@recall/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest, uploadRequest } from "../../lib/api";

export const documentKeys = {
  all: ["documents"] as const,
  list: (query: Partial<ListDocumentsQuery>) => ["documents", "list", query] as const,
  count: (status: DocumentStatus | "all") => ["documents", "count", status] as const,
  detail: (id: string) => ["documents", "detail", id] as const,
};
export const collectionKeys = { all: ["collections"] as const };

const listSchema = paginatedSchema(documentSummarySchema);
const detailEnvelope = z.object({ document: documentDetailSchema });
const collectionsEnvelope = z.object({ items: z.array(collectionWithCountSchema) });
const collectionEnvelope = z.object({ collection: collectionWithCountSchema });
const noContent = z.undefined();

/**
 * How often screens re-check items the worker hasn't finished. TanStack Query pauses the
 * timer while the tab is hidden, and it stops as soon as nothing is queued or processing.
 */
export const PROCESSING_POLL_MS = 3000;
const inProgress = (status: DocumentStatus) => status === "queued" || status === "processing";

/** Builds the query string, leaving out defaults and empty values so URLs stay short. */
export function toSearch(query: Partial<ListDocumentsQuery>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `?${search}` : "";
}

export function useDocuments(query: Partial<ListDocumentsQuery>) {
  return useQuery({
    queryKey: documentKeys.list(query),
    queryFn: ({ signal }) =>
      apiRequest(`/documents${toSearch(query)}`, { schema: listSchema, signal }),
    // Keep the old page on screen while the next one loads.
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some((doc) => inProgress(doc.status)) ? PROCESSING_POLL_MS : false,
  });
}

/** Total documents with a status (or all), using a one-item page. */
export function useDocumentCount(status: DocumentStatus | "all") {
  return useQuery({
    queryKey: documentKeys.count(status),
    queryFn: async ({ signal }) => {
      const query = status === "all" ? { limit: 1 } : { limit: 1, status };
      const page = await apiRequest(`/documents${toSearch(query)}`, { schema: listSchema, signal });
      return page.total;
    },
    // The queued and processing tiles drain on their own, so keep them current while non-zero.
    refetchInterval: (query) =>
      status !== "all" && inProgress(status) && (query.state.data ?? 0) > 0
        ? PROCESSING_POLL_MS
        : false,
  });
}

export function useCollections() {
  return useQuery({
    queryKey: collectionKeys.all,
    queryFn: ({ signal }) => apiRequest("/collections", { schema: collectionsEnvelope, signal }),
    select: (data) => data.items,
  });
}

function useInvalidateLibrary() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: documentKeys.all }),
      // Collection document counts change too.
      queryClient.invalidateQueries({ queryKey: collectionKeys.all }),
    ]);
}

export function useCreateNote() {
  const invalidate = useInvalidateLibrary();
  return useMutation({
    mutationFn: (input: CreateNoteInput) =>
      apiRequest("/documents/notes", { method: "POST", body: input, schema: detailEnvelope }),
    onSuccess: () => invalidate(),
  });
}

export function useSaveUrl() {
  const invalidate = useInvalidateLibrary();
  return useMutation({
    mutationFn: (input: CreateUrlDocumentInput) =>
      apiRequest("/documents/url", { method: "POST", body: input, schema: detailEnvelope }),
    onSuccess: () => invalidate(),
  });
}

export type UploadInput = UploadPdfFields & {
  file: File;
  onProgress?: (fraction: number) => void;
};

export function useUploadPdf() {
  const invalidate = useInvalidateLibrary();
  return useMutation({
    mutationFn: ({ file, title, tags, collectionIds, onProgress }: UploadInput) => {
      const form = new FormData();
      if (title) form.append("title", title);
      for (const tag of tags ?? []) form.append("tags", tag);
      for (const id of collectionIds ?? []) form.append("collectionIds", id);
      // The file goes last, so the text fields are already parsed when it streams in.
      form.append("file", file, file.name);
      return uploadRequest("/documents/upload", form, {
        schema: detailEnvelope,
        ...(onProgress ? { onProgress } : {}),
      });
    },
    onSuccess: () => invalidate(),
  });
}

export function useDocument(id: string) {
  return useQuery({
    queryKey: documentKeys.detail(id),
    queryFn: ({ signal }) =>
      apiRequest(`/documents/${encodeURIComponent(id)}`, { schema: detailEnvelope, signal }),
    select: (data) => data.document,
    refetchInterval: (query) => {
      const status = query.state.data?.document.status;
      return status && inProgress(status) ? PROCESSING_POLL_MS : false;
    },
  });
}

/** Retries a failed item. The server allows this only for failed items, and rate-limits it. */
export function useReprocessDocument(id: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateLibrary();
  return useMutation({
    mutationFn: () =>
      apiRequest(`/documents/${encodeURIComponent(id)}/reprocess`, {
        method: "POST",
        schema: detailEnvelope,
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(documentKeys.detail(id), data);
      await invalidate();
    },
  });
}

/**
 * Metadata edits show at once and roll back if the server refuses them.
 * New note text is not applied optimistically: it changes processing state,
 * so the screen waits for the server's version.
 */
export function useUpdateDocument(id: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateLibrary();
  const key = documentKeys.detail(id);
  return useMutation({
    mutationFn: (input: UpdateDocumentInput) =>
      apiRequest(`/documents/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: input,
        schema: detailEnvelope,
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ document: DocumentDetail }>(key);
      if (previous && input.noteText === undefined) {
        const next: DocumentDetail = { ...previous.document };
        if (input.title !== undefined) next.title = input.title;
        if (input.tags !== undefined) next.tags = input.tags;
        if (input.collectionIds !== undefined) next.collectionIds = input.collectionIds;
        if (input.description === null) delete next.description;
        else if (input.description !== undefined) next.description = input.description;
        queryClient.setQueryData(key, { document: next });
      }
      return { previous };
    },
    onError: (_err, _input, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
    },
    onSettled: () => invalidate(),
  });
}

export function useDeleteDocument(id: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateLibrary();
  return useMutation({
    mutationFn: () =>
      apiRequest(`/documents/${encodeURIComponent(id)}`, { method: "DELETE", schema: noContent }),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: documentKeys.detail(id) });
      await invalidate();
    },
  });
}

export function useCreateCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCollectionInput) =>
      apiRequest("/collections", { method: "POST", body: input, schema: collectionEnvelope }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: collectionKeys.all }),
  });
}

/** Renames show at once and roll back if the server refuses (e.g. a duplicate name). */
export function useUpdateCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCollectionInput }) =>
      apiRequest(`/collections/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: input,
        schema: collectionEnvelope,
      }),
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey: collectionKeys.all });
      const previous = queryClient.getQueryData<{ items: CollectionWithCount[] }>(
        collectionKeys.all,
      );
      if (previous && input.name !== undefined) {
        const name = input.name;
        queryClient.setQueryData(collectionKeys.all, {
          items: previous.items.map((c) => (c.id === id ? { ...c, name } : c)),
        });
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(collectionKeys.all, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: collectionKeys.all }),
  });
}

export function useDeleteCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/collections/${encodeURIComponent(id)}`, { method: "DELETE", schema: noContent }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: collectionKeys.all }),
        // Documents lose the membership.
        queryClient.invalidateQueries({ queryKey: documentKeys.all }),
      ]),
  });
}
