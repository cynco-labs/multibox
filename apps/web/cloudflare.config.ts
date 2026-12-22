import { bindings, defineConfig } from "cf/config";
import { loadEnv } from "vite-plus";

const requiredSecrets = [
  "VITE_CONVEX_URL",
  "WORKOS_CLIENT_ID",
  "WORKOS_API_KEY",
  "WORKOS_COOKIE_PASSWORD",
  "WORKOS_REDIRECT_URI",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "MULTIBOX_SERVER_JWT_PRIVATE_KEY",
  "TRIGGER_SECRET_KEY",
];

const optionalSecrets = [
  "CHATGPT_CLIENT_ID",
  "CHATGPT_CLIENT_SECRET",
  "CHATGPT_REDIRECT_URI",
  "CHATGPT_DEVICE_LOGIN",
  "MULTIBOX_ANTHROPIC_GZIP",
  "AI_GATEWAY_URL",
  "AI_GATEWAY_TOKEN",
];

export default defineConfig(({ mode }) => {
  const local = mode === "development" ? loadEnv(mode, import.meta.dirname, "") : {};
  const declared = [...requiredSecrets, ...optionalSecrets.filter((name) => name in local)];
  return {
    worker: {
      name: "multibox-web",
      domains: ["multibox.cynco.ai"],
      entrypoint: "./src/server.ts",
      compatibilityDate: "2026-12-19",
      compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
      observability: { enabled: true },
      env: {
        ...Object.fromEntries(declared.map((name) => [name, bindings.secret()])),
        MOBILE_AUTH_RATE_LIMITER: bindings.rateLimit({ namespace: "1001", simple: { limit: 120, period: 60 } }),
        AUTOMATION_WEBHOOK_RATE_LIMITER: bindings.rateLimit({ namespace: "1002", simple: { limit: 120, period: 60 } }),
      },
    },
  };
});
