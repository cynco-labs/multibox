# ADR 0014: Rate limits

**Status:** Accepted.

## Decisions

- Every entry point that spends Kael money or a third-party quota is rate limited per user: agent turns and PR reviews (Trigger.dev compute, model keys), new threads, projects, Pilots, subagents and crew threads (machines), upload keys (R2), the GitHub API routes (the user's and the App's GitHub quota) and changes to model connections and MCP servers (Vault, provider and server checks). The limits are token buckets from the Convex rate-limiter component (`@convex-dev/rate-limiter`), all in `packages/backend/convex/lib/rateLimits.ts`.
- Limits are enforced inside the Convex mutation that creates the thing, so web, mobile, automatic turns and the Worker all count against the same bucket, and a request that fails for another reason rolls its token back with the transaction. Routes that only call GitHub or Vault consume a token through `rateLimits.consumeRoute` before they start.
- Starting a turn checks the agent-turn bucket (`rateLimits.checkAgentTurn`) before it prepares the machine, and `messages.createTurn` spends the token, so a user past the limit never wakes a machine. Automatic turns (Autopilot, Pilot and subagent reports) run as their owner and count toward the owner's bucket.
- Each bucket's burst is set so a heavy user working by hand never reaches it, and its hourly rate so a script cannot run up unbounded cost: an agent turn is up to 60 minutes of compute, so 100 turns at once and 600 an hour is far beyond what one person can supervise.
- Convex fails with `ConvexError({ code: "RATE_LIMITED", limit, retryAfterMs, message })`. The Worker turns it into HTTP 429 with `Retry-After`, and web and mobile show the message, which says how long to wait (`packages/shared/src/rate-limit.ts`).
- GitHub webhook deliveries are limited per App installation (per repository for a delivery without one), after the signature is checked and only for deliveries that trigger work.
- Mobile sign-in (`/api/mobile/auth`) is unauthenticated, so it is limited per client IP with the Workers rate-limiting binding (`MOBILE_AUTH_RATE_LIMITER` in `apps/web/cloudflare.config.ts`, 120 requests a minute). A Convex bucket would cost a Convex write per anonymous request and leave a row per IP that rotating addresses grow without bound; the binding counts at the edge for free. The limit is high because many phones share one carrier IP.

- An automation's webhook (`/api/automations/webhook/<id>`) is limited twice: per client IP at the edge (`AUTOMATION_WEBHOOK_RATE_LIMITER`), and per automation in Convex, spent only by calls with the right secret so a stranger cannot use up the owner's calls. The turns it starts count toward the owner's agent-turn and new-thread buckets, and each automation has its own daily limit ([ADR 0021](0021-automations.md)).

## Rejected

- The Workers binding for every route: it counts per Cloudflare location, allows only 10- or 60-second windows, and cannot be tested or read from Convex, so a user could spread requests across locations and automatic turns started outside the Worker would not count.
- A cap on concurrent turns per user: limits bound how fast cost grows, not how many machines run at once. Revisit if concurrent runs become the cost problem.
