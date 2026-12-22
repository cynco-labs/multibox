# ADR 0018: Google, xAI and OpenRouter models

**Status:** Accepted.

## Decisions

- A thread can run on a model from Anthropic, OpenAI, Google, xAI or OpenRouter, each with the user's own API key. `AGENT_PROVIDERS` in `packages/backend/convex/lib/projectSettings.ts` is the list; labels, key pages and key prefixes sit in `agentModels.ts` next to it. Adding a provider means one entry in each of those, a logo, and a case in `providerModel` (`apps/web/src/lib/agent-model-server.ts`). Types fail until all of them exist.
- Keys are stored in WorkOS Vault with the others and read by the worker for each turn. They never enter the sandbox ([ADR 0011](0011-own-harness-outside-the-vm.md)).
- Anthropic and OpenAI models still come from Boat's list. The other three come from [models.dev](https://models.dev), which Kael already reads for prices. It lists a model when it can call tools, answers only in text, is neither deprecated nor in beta, and came out in the last 400 days. Aliases and routing variants of the same model are left out.
- The default and utility models of each new provider are named in `PREFERRED`. When models.dev no longer lists one, the newest listed model takes its place, so a retired model never leaves a provider without a default.
- If models.dev cannot be read, those three providers show no models until it can. Anthropic and OpenAI are unaffected.
- Gemini runs on the Gemini API, Grok on xAI's Responses API with storage off, and OpenRouter on its chat API. Claude models on OpenRouter ask for prompt caching, which Anthropic does not do on its own.
- With `AI_GATEWAY_URL` set, all five providers go through Cloudflare AI Gateway.

## Rejected

- OpenRouter as the only way to reach other models: it adds a middleman to users who already hold a Google or xAI key.
- Asking each provider's API for its models: the replies do not say which models call tools or which reasoning efforts they take.
