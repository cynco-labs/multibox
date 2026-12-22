# Self-hosting Kael

Kael needs six services: Convex, WorkOS, GitHub, Boat, Cloudflare R2 and Trigger.dev. The web app is a Cloudflare Worker, deployed with `cf`. Local development runs the same Worker in workerd through the Cloudflare Vite plugin.

## Where variables go

| Place | Local development | Production |
| --- | --- | --- |
| **Convex** | `pnpm --filter @kael/backend exec convex env set NAME` | the same, with `--prod` |
| **Web** | `apps/web/.env` | Worker secrets, uploaded by `cf deploy --secrets-file` |
| **Trigger.dev** | `apps/web/.env` | Trigger.dev environment settings |

| Variable | Convex | Web | Trigger.dev |
| --- | :-: | :-: | :-: |
| `WORKOS_CLIENT_ID` | ✓ | ✓ | ✓ |
| `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_REDIRECT_URI` | | ✓ | ✓ |
| `VITE_CONVEX_URL` | | ✓ | ✓ |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | | ✓ | ✓ |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | | ✓ | ✓ |
| `GITHUB_WEBHOOK_SECRET` | | ✓ | |
| `MULTIBOX_SERVER_JWT_PRIVATE_KEY` | | ✓ | ✓ |
| `MULTIBOX_SERVER_JWKS` | ✓ | | |
| `MULTIBOX_ENV_SECRET` | ✓ | | |
| `BOAT_OAUTH_CLIENT_ID`, `BOAT_OAUTH_CLIENT_SECRET` | ✓ | | |
| `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | ✓ | | |
| `TRIGGER_SECRET_KEY` | | ✓ | |

Never put a secret in a variable that starts with `VITE_` or `EXPO_PUBLIC_`: those ship to the client.

The Worker only receives variables that `apps/web/cloudflare.config.ts` declares. Every Web variable above is declared there as a secret the Worker requires, and local development warns about any that are missing. `CHATGPT_CLIENT_ID`, `CHATGPT_CLIENT_SECRET`, `CHATGPT_REDIRECT_URI`, `CHATGPT_DEVICE_LOGIN`, `MULTIBOX_ANTHROPIC_GZIP`, `AI_GATEWAY_URL` and `AI_GATEWAY_TOKEN` are optional: set them as Worker secrets in production, and in `apps/web/.env` for local development. A new Web variable must be added to that file too.

## Set up each service

For local development, use `http://localhost:3001` wherever a URL below says `https://<your-app>`. GitHub cannot reach localhost, so webhooks need a tunnel.

### Convex

Run `pnpm dev:setup` and follow the prompts. Use the deployment URL as `VITE_CONVEX_URL`.

Set `MULTIBOX_ENV_SECRET` to a long random string before anyone saves an environment variable. It encrypts them, so never change it.

### WorkOS

1. Follow Convex's guide to [add AuthKit to an existing app](https://docs.convex.dev/auth/authkit/add-to-app), using the **Standard WorkOS team** flow.
2. Add the redirect URIs `https://<your-app>/callback`, `http://localhost:3001/callback` and, for mobile, `multibox://auth/callback`. `WORKOS_REDIRECT_URI` is the one for the environment you are setting up. Claude Code, Codex, OpenCode and Grok Build reach the model through this address from the sandbox, so they need it to be public and https. With a localhost address, only Kael's own agent runs.
3. Add the sign-out URIs `https://<your-app>` (as the default) and `http://localhost:3001` under **Applications → your application → Redirects**. Without one, signing out ends on a WorkOS error page.
4. Allow your app's origins in the session CORS settings, including `http://localhost:3001`.
5. Keep the `client_id`, `sub`, `sid` and `exp` claims in access tokens.
6. Also put `WORKOS_CLIENT_ID` in `packages/backend/.env.local`.

`WORKOS_CLIENT_ID` must be the same everywhere. If it differs, Convex logs `No auth provider found matching the given token`.

### ChatGPT plan usage (optional)

WorkOS signs users into Kael. On the website, **Settings → Models → Continue with ChatGPT** connects a subscription for GPT runs, reviews and related text generation. A user can keep an API key saved and choose which source to charge for new runs. A usage limit pauses plan requests until the user resumes them or selects another source.

**Device sign-in** is available by default when no website client is configured. It uses the [Login with ChatGPT SDK](https://github.com/opencoredev/login-with-chatgpt) and the public Codex client. Users approve a one-time code at OpenAI. If the ChatGPT account has a different verified email from the Kael account, WorkOS emails a one-time code to the ChatGPT address and the user enters it to finish. This stops another user from linking the approval to their account. It needs WorkOS to send Magic Auth emails, which is the default (**Emails → Configuration** in the WorkOS dashboard). They may need to [enable device code login](https://developers.openai.com/codex/auth/#preferred-device-code-authentication-beta) in their account or workspace. Kael stores refreshable credentials in WorkOS Vault so its cloud worker can run agents. Disconnect removes them from Kael and requests revocation from OpenAI.

The SDK relies on Codex endpoints that can change. The Models page shows five-hour and weekly allowances only when Codex reports them. Missing usage data does not block inference. Set `CHATGPT_DEVICE_LOGIN=false` in both the web and Trigger.dev environments to disable this path. Check permission for your hosted deployment with OpenAI before enabling user access. [OpenAI’s open-source registration guide](https://developers.openai.com/siwc/token-sharing-open-source) describes a separate flow for local apps.

**Registered website OAuth** takes precedence for new connections when both server variables below are set. [Request hosted access](https://openai.com/form/sign-in-with-chatgpt-interest/) for `resource.invoke` and `chatgpt.tokens.use.direct` on `https://api.openai.com/v1`. Configure the web app and Trigger.dev with the same values.

- `CHATGPT_CLIENT_ID` is the approved website client ID.
- `CHATGPT_REDIRECT_URI` is the exact registered callback, such as `https://multibox.com/api/harness/chatgpt`.
- Set `CHATGPT_CLIENT_SECRET` only for confidential clients using `client_secret_basic`.

Website OAuth connections use [ChatGPT usage settings](https://chatgpt.com/settings/usage) for limits and resets. To change connection types, disconnect first and sign in again.

### Cloudflare AI Gateway (optional)

Without it, turns call the model providers directly. With it, calls made with a user's API key go through [AI Gateway](https://developers.cloudflare.com/ai-gateway/), which records each call's model, tokens, cost and duration, tagged with the user's ID. Turns that run on a ChatGPT plan stay direct, because AI Gateway has no endpoint for ChatGPT's backend.

1. Create a gateway in the Cloudflare dashboard under **AI** → **AI Gateway**, and a token for it with **Create token for this gateway**.
2. Set `AI_GATEWAY_URL` to `https://gateway.ai.cloudflare.com/v1/<account-id>/<gateway-id>` and `AI_GATEWAY_TOKEN` to the token, in both the web and Trigger.dev environments.

Kael asks the gateway not to cache, because a turn must never get another request's reply, and not to retry, because the harness retries itself. It also asks it not to store request and response bodies, because they hold users' code. Leave the gateway's caching off.

### GitHub App

Create a GitHub App that any account can install.

- **Permissions:** read and write for Contents and Pull requests; read for Actions, Checks, Commit statuses and Issues.
- **Callback URL:** `https://<your-app>/api/github/authorize/callback`
- **Expire user authorization tokens:** on
- **Request user authorization (OAuth) during installation:** off
- **Webhook URL:** `https://<your-app>/api/github/webhook`, with a random secret that you also set as `GITHUB_WEBHOOK_SECRET`
- **Webhook events:** Check run, Check suite, Issue comment, Pull request, Pull request review, Pull request review comment, Pull request review thread, Push, Status

`GITHUB_APP_PRIVATE_KEY` accepts the PEM file GitHub gives you, as is, with escaped newlines or base64-encoded.

### Server signing key

Pilots and pull request autopilot use this key to act as a thread's owner while the owner is away. Generate it once:

```bash
node -e 'const {generateKeyPairSync}=require("crypto");const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});console.log(privateKey.export({type:"pkcs8",format:"pem"}).replace(/\n/g,"\\n"));console.log(JSON.stringify({keys:[{...publicKey.export({format:"jwk"}),alg:"ES256",use:"sig",kid:"multibox-server"}]}))'
```

The first line is `MULTIBOX_SERVER_JWT_PRIVATE_KEY`. The second is `MULTIBOX_SERVER_JWKS`.

### Boat

Register an OAuth app and set the client ID and secret it returns:

```bash
boat app create "Kael" --redirect-uri https://<your-app>/api/boat/callback
```

Each user connects their own Boat account in Settings → Sandboxes. There is no machine image to build. Saved setup snapshots need a paid Boat plan; on the trial, machines start from Boat's stock image.

### Cloudflare R2

R2 stores uploaded images and screenshots. Create a bucket and an API token with **Object Read & Write**, then add a CORS policy that allows `GET` and `PUT` with the `Content-Type` header from your app's origins.

### Trigger.dev

Create a project and set `TRIGGER_PROJECT_REF` to its ref in `apps/web/.env` and in the Trigger.dev production environment. `trigger.config.ts` throws without it, and deployed workers load that file too, so a deploy fails at indexing if the production environment lacks it.

## Deploy

Use the Workers Paid plan. Workers Free allows 10 ms of CPU time and 50 subrequests per request, which server rendering and API routes that sign tokens and call Convex, WorkOS and GitHub are likely to exceed. Paid allows 5 minutes and 10,000. Sign in with `cf auth login`, or set `CLOUDFLARE_API_TOKEN`.

Deploy in this order, so each part finds what it depends on:

```bash
pnpm --filter @kael/backend run deploy
pnpm --filter web run trigger:deploy
```

The first time, put the Web variables in `apps/web/.env.production.local`, with the production Convex URL as `VITE_CONVEX_URL`, and deploy the Worker with them as its secrets:

```bash
cd apps/web
pnpm exec cf deploy --secrets-file .env.production.local
```

After that, `pnpm deploy:web` from the repository root deploys Convex, then builds the web app against that deployment and deploys the Worker. Secrets carry over between deploys. Change one from `apps/web` with `pnpm exec cf workers secrets update <NAME> --text '<value>'`.

The Worker is served on its `workers.dev` address until you add a custom domain to `worker.domains` in `apps/web/cloudflare.config.ts`. Its zone must be in the same Cloudflare account. Use that address wherever a URL above says `https://<your-app>`.

### Continuous deployment

`.github/workflows/deploy.yml` deploys every push to `main` once the `check` workflow passes on it, in the order above, then requests the site and checks that an API route refuses a request without a session. Run it by hand from the Actions tab to redeploy. Trigger.dev limits how often an organization can deploy. When that limit is reached, the workflow tries again every 15 minutes for up to two and a half hours, and the web app keeps its previous version until the tasks are deployed. If the release changes neither Convex nor the tasks, run the workflow by hand with `web_only` to deploy just the web app. It runs in the `production` GitHub environment, which only `main` can deploy to, and needs:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `CONVEX_DEPLOY_KEY` | `pnpm --filter @kael/backend exec convex deployment token create github-actions-deploy --prod` |
| Secret | `TRIGGER_ACCESS_TOKEN` | A Trigger.dev personal access token |
| Secret | `CLOUDFLARE_API_TOKEN` | An account token with Workers Scripts Write, Account Settings Read and Workers Tail Read on the account, and Workers Routes Write, Zone Read and DNS Write on the app's zone |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | The account that holds the Worker |
| Variable | `TRIGGER_PROJECT_REF` | The Trigger.dev project ref |
| Variable | `VITE_CONVEX_URL` | The production Convex URL |
| Variable | `WEB_URL` | The app's public URL |

Worker secrets are not part of the workflow: they carry over between deploys, so set or change them with `cf workers secrets update` as above.

## Failure alerts

Kael reports failures through Cloudflare Workers Logs and Trigger.dev alerts, with no other service.

- **Server errors.** Every API response with a 5xx status writes an `ERROR` log line with its method, path and full cause, such as `POST /api/github/webhook failed with 500`. Find them in the Worker's Workers Logs in the Cloudflare dashboard, by searching for `failed with 5`. Expected 4xx answers are not logged.
- **The `health` task.** Every 15 minutes in production, this Trigger.dev task fails when the site does not answer `GET /` with 200, or when, in the last 60 minutes, at least 5 agent runs failed, on at least 3 threads, and they were at least half of the runs that finished. Its error message gives the numbers. A single failed run is not an alert, because many failures are the user's own, such as a revoked model key. Set `MULTIBOX_WEB_URL` to the app's public URL in the Trigger.dev production environment so the task checks the site; without it, it checks only runs.
- **Getting told.** Alerts are set up in the Trigger.dev dashboard, not in code. On the project's **Alerts** page, add an **Any run failing** alert for the production environment with an email channel. A failed `health` run then emails you, as does a failed run of any other task.

For the mobile app, see its [README](../apps/mobile/README.md).
