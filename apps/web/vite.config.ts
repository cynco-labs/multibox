import { defineConfig } from "vite-plus";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import babel from "@rolldown/plugin-babel";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

const react = () => [viteReact(), babel({ presets: [reactCompilerPreset()] })];

const config = defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: process.env.VITEST === "true"
      ? [
          { find: /^vitest$/, replacement: "vite-plus/test" },
          { find: /^cloudflare:workers$/, replacement: new URL("./src/lib/cloudflare-workers.fake.ts", import.meta.url).pathname },
        ]
      : [],
  },
  server: {
    watch: {
      ignored: ["**/.trigger/**"],
    },
  },
  worker: { format: "es" },
  test: { server: { deps: { inline: ["@effect/vitest"] } } },
  plugins:
    process.env.VITEST === "true"
      ? [react()]
      : [
          cloudflare({ viteEnvironment: { name: "ssr" } }),
          devtools(),
          tailwindcss(),
          tanstackStart(),
          react(),
        ],
});

export default config;
