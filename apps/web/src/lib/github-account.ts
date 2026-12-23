import { useQuery } from "@tanstack/react-query";

import { fetchJson } from "#/lib/fetch-json";

export type GithubAccountStatus =
  | { status: "connected" | "reconnect"; login: string; installUrl?: string }
  | { status: "disconnected"; installUrl?: string };

export const GITHUB_ACCOUNT_QUERY_KEY = ["github", "account"];

export function useGithubAccount(enabled = true) {
  return useQuery({
    queryKey: GITHUB_ACCOUNT_QUERY_KEY,
    enabled,
    retry: false,
    staleTime: 60_000,
    queryFn: () => fetchJson<GithubAccountStatus>("/api/github/account"),
  });
}
