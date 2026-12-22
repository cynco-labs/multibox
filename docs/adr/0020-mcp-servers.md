# ADR 0020: MCP servers

**Status:** Accepted.

## Decisions

- A user connects remote MCP servers over Streamable HTTP in Settings. A server belongs to the user, for every project or chosen ones. The worker connects at the start of a turn on Kael's own loop, and the tools run from there, never from the VM.
- The client is `@ai-sdk/mcp`, which the AI SDK already brought in. It speaks the 2026-07-28 protocol and falls back to `initialize` for older servers. Kael does not use its tool conversion, because names, limits and schemas need Kael's rules.

## Secrets

- Everything about a server is in WorkOS Vault ([ADR 0004](0004-secrets-vault-and-sessions.md)) and nothing is in Convex, because a server's address often holds a key too. One record per user lists the servers (`mcp-servers`). One record per server holds its token, header or OAuth state (`mcp-secrets`), so refreshing one server's token does not conflict with another change.
- The browser gets the list, never the credentials. Logs name a server by its ID and a reason from a fixed list. The raw error is dropped, because the client's messages contain the response body and the address.
- A result that repeats the credential or the address has it replaced before the model sees it.
- Removing a server deletes its secret before its entry, and again after. Every save checks afterwards that the server still exists. A token refresh that ends after a removal therefore cannot bring it back. Kael does not revoke the token at the server, because the client offers no way to do it.

## Network guard

- Every request, including OAuth discovery, goes through `mcp-http-server.ts`: https only, a host name rather than an IP address, no local names, at most 10 MB. A redirect is never followed by the platform. The MCP endpoint may not redirect. During discovery each hop is checked again.
- The worker uses `guarded-fetch`, which checks the address of the socket it opens, so DNS cannot change in between. Cloudflare Workers has no such hook. There Kael resolves the name first and refuses private addresses, which leaves a gap if the DNS answer changes before the request. The web server uses it only for sign-in and the Test button, and Workers has no private network behind it.

## Sign-in

- OAuth uses PKCE and the `resource` parameter. Kael names itself by a client document at `/api/mcp/client` where the server accepts one, and registers itself otherwise. A server that allows neither needs an access token.
- The pending sign-in is in the server's own Vault record, not a cookie. It ends after 15 minutes, works once, and only for the user and WorkOS session that started it.
- When the server says it returns `iss`, an answer without it is refused. The client library checks `iss` only when it is present.
- One refresh runs at a time per server, held by a lease as for ChatGPT. It finishes even if the turn stops waiting, because a server that rotates tokens has already spent the old one. Only `invalid_grant` deletes the tokens; an outage keeps them.

## Tools in a turn

- Names are `mcp__<server>__<tool>`, so no server can replace a built-in tool. A name that had to be changed or shortened ends in a hash of the original. A server keeps its prefix when others are removed.
- MCP tools come after the built-in ones, sorted by server and name, so the request's prefix stays the same between turns ([ADR 0011](0011-own-harness-outside-the-vm.md)). A server that goes down or changes its tools still costs one cache miss.
- Limits: 100 tools and 100,000 characters of definitions in a turn, 10,000 for one tool, 40,000 characters of text from a call. Images and files are named, not passed on.
- Input schemas are rebuilt from the keywords both providers accept, with an object at the top. Combiners at the top become optional properties, and the server still validates the call.
- A server has 8 seconds to connect and list its tools, while the machine is being prepared. A server that is late, down or refuses access is left out, and the turn's notes say which and why. A call may take 5 minutes and is not repeated, because it may have taken effect.
- Descriptions and results are untrusted. The system prompt says so when a turn has MCP tools. A server's own instructions, prompts, resources and requests for input are not used.

## Who gets the tools

- Threads, side threads, crew threads, Pilots and subagents on their own machine get their user's servers for the project. Kael does not ask before a call, so a turn that Autopilot or a Pilot starts can change things on a server with nobody watching. Settings says this when a server is added.
- Subagents that share their parent's machine get none. They are read-only, and a server's `readOnlyHint` is its own claim.
- Command-line agents ([ADR 0019](0019-command-line-agents.md)) get none. They run in the VM, so they would need the credential there or a second proxy like the one for models. Settings says so.

## Rejected

- Servers over stdio: they are programs, and would run beside the worker's secrets or in the VM.
- The older HTTP+SSE transport: the protocol has replaced it.
- A Convex table for names and addresses: it would add a schema and a second place to delete from, and put addresses with keys in plain text.
