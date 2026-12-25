import {
  askResponseSchema,
  conversationDetailSchema,
  conversationSummarySchema,
  paginatedSchema,
  type AskRequest,
  type AskResponse,
  type ConversationDetail,
} from "@recall/shared";
import { useMutation, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiClientError, apiRequest } from "../../lib/api";

export const conversationKeys = {
  all: ["conversations"] as const,
  list: () => ["conversations", "list"] as const,
  detail: (id: string) => ["conversations", "detail", id] as const,
};

/** The sidebar shows the 50 most recently active conversations (the API's page limit). */
export const CONVERSATION_LIST_LIMIT = 50;

const listSchema = paginatedSchema(conversationSummarySchema);
const conversationEnvelope = z.object({ conversation: conversationSummarySchema });

const noRetryOn = (statuses: number[]) => (count: number, error: Error) =>
  !(error instanceof ApiClientError && statuses.includes(error.status)) && count < 1;

/** Newest first, a page at a time; the sidebar asks for the next page with "Show more". */
export function useConversations() {
  return useInfiniteQuery({
    queryKey: conversationKeys.list(),
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) =>
      apiRequest(
        `/ai/conversations?limit=${String(CONVERSATION_LIST_LIMIT)}&page=${String(pageParam)}`,
        { schema: listSchema, signal },
      ),
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
}

export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: conversationKeys.detail(id ?? ""),
    queryFn: ({ signal }) =>
      apiRequest(`/ai/conversations/${encodeURIComponent(id ?? "")}`, {
        schema: conversationDetailSchema,
        signal,
      }),
    enabled: id !== undefined,
    retry: noRetryOn([400, 401, 404]),
  });
}

/**
 * Asks a question. The server saves nothing when answering fails, so the caller keeps the
 * question and can send it again. Never retried automatically: each attempt can cost money.
 */
export function useAsk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: AskRequest) =>
      apiRequest("/ai/ask", { method: "POST", body: request, schema: askResponseSchema }),
    onSuccess: (data: AskResponse) => {
      const key = conversationKeys.detail(data.conversation.id);
      queryClient.setQueryData<ConversationDetail>(key, (previous) => ({
        conversation: data.conversation,
        messages: [...(previous?.messages ?? []), data.question, data.answer],
      }));
      return queryClient.invalidateQueries({ queryKey: conversationKeys.list() });
    },
  });
}

export function useRenameConversation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) =>
      apiRequest(`/ai/conversations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { title },
        schema: conversationEnvelope,
      }),
    onSuccess: ({ conversation }) => {
      queryClient.setQueryData<ConversationDetail>(conversationKeys.detail(id), (previous) =>
        previous ? { ...previous, conversation } : previous,
      );
      return queryClient.invalidateQueries({ queryKey: conversationKeys.list() });
    },
  });
}

export function useDeleteConversation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest(`/ai/conversations/${encodeURIComponent(id)}`, {
        method: "DELETE",
        schema: z.undefined(),
      }),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: conversationKeys.detail(id) });
      return queryClient.invalidateQueries({ queryKey: conversationKeys.list() });
    },
  });
}
