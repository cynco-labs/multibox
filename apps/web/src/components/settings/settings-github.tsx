import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { GITHUB_ACCOUNT_QUERY_KEY, useGithubAccount } from "#/lib/github-account";

export function SettingsGithub() {
  const queryClient = useQueryClient();
  const githubRefused = useRouterState({
    select: (state) => new URLSearchParams(state.location.searchStr).get("github") === "failed",
  });
  const { data, isError } = useGithubAccount();
  const facts = useMemo(() => ({ github: { account: data ?? null, failed: isError }, githubRefused }), [data, githubRefused, isError]);
  const asks = {
    githubChanged: () => {
      queryClient.removeQueries({ queryKey: ["github", "repositories"] });
      queryClient.removeQueries({ queryKey: ["github", "branches"] });
      queryClient.removeQueries({ queryKey: ["github", "installation"] });
      return queryClient.invalidateQueries({ queryKey: GITHUB_ACCOUNT_QUERY_KEY });
    },
  };
  return <BloodScreen name="settings.github" facts={facts} asks={asks} />;
}
