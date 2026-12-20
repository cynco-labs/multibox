# ADR 0013: Web App on Cloudflare Workers

**Status:** Accepted

## Decisions

- The web app runs as a Cloudflare Worker, built by the Cloudflare Vite plugin and deployed with `cf`. It replaced Vercel and Nitro on 2026-12-19, because the project owner chose Cloudflare as the platform. TanStack Start's server functions and routes run unchanged.
- The project is configured by `apps/web/cloudflare.config.ts` and has no Wrangler configuration, because `cf` treats a project with a Wrangler file as unmigrated.
- `vp dev` and `vp preview` run the server in workerd, so local development meets Workers runtime limits before a deploy does.
- A Worker only receives variables its config declares, in development as well. Every variable the server needs is declared as a secret the Worker requires, so the list of what a deployment must set lives in one file, and `vp dev` warns about a missing one.
- Optional variables are not declared in production, because a declared secret is one the Worker requires. Set on the Worker, they reach it as any secret does. In development they are declared only when `apps/web/.env` sets them, because undeclared keys are dropped from local files and a declared one that is missing prints a warning.
- `nodejs_compat` is set explicitly, because the server uses `node:crypto`, `node:zlib` and libraries that read `process.env`.
- The upload is about 40 MB, or 8 MB gzipped, under the 64 MiB Worker size limit. Shiki's grammars and Mermaid are a large part of it, because SSR renders the same components as the client. Startup measured 36 ms locally with `cf workers check`. Workers Paid is required for its CPU and subrequest limits per request, not for size.
- Deploys are manual: `pnpm deploy:web` runs Convex's deploy, which builds and deploys the Worker against that deployment. Vercel's deploy of every push to `main` went with it.
- Trigger.dev keeps running turns, and Boat keeps running machines. The project owner kept both on 2026-12-19.

## Rejected

- Turns in a Durable Object per thread, or in Workflows: it would rewrite the runner, streaming, Stop and hand-over ([ADR 0011](0011-own-harness-outside-the-vm.md)) with no gain for users while Trigger.dev's limits and cost are not a problem.
- Machines on Cloudflare Containers through the Sandbox SDK: it has no desktop or Chrome, restores only files after sleep where Boat resumes processes, has no forks, and moves compute cost from each user's Boat account to Multibox ([ADR 0001](0001-boat-sandboxes-and-lifecycle.md)).
- Nitro's `cloudflare_module` preset: it builds a Worker, but deploying its output means Wrangler.
