import {
  publicUserSchema,
  type LoginInput,
  type PublicUser,
  type SignupInput,
} from "@recall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiClientError, apiRequest } from "../../lib/api";

export const currentUserKey = ["auth", "me"] as const;

const userEnvelope = z.object({ user: publicUserSchema });

/** Resolves to the signed-in user, or null when signed out. Other failures are real errors. */
async function fetchCurrentUser(signal: AbortSignal): Promise<PublicUser | null> {
  try {
    const { user } = await apiRequest("/auth/me", { schema: userEnvelope, signal });
    return user;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) return null;
    throw err;
  }
}

export function useCurrentUser() {
  return useQuery({
    queryKey: currentUserKey,
    queryFn: ({ signal }) => fetchCurrentUser(signal),
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, err) =>
      err instanceof ApiClientError && err.code === "NETWORK_ERROR" && failureCount < 2,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) =>
      apiRequest("/auth/login", { method: "POST", body: input, schema: userEnvelope }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(currentUserKey, user);
    },
  });
}

export function useSignup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SignupInput) =>
      apiRequest("/auth/signup", { method: "POST", body: input, schema: userEnvelope }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(currentUserKey, user);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest("/auth/logout", { method: "POST", schema: z.null() }),
    onSuccess: () => {
      // Drop every cached query so no private data survives into the next session.
      queryClient.clear();
      queryClient.setQueryData(currentUserKey, null);
    },
  });
}
