import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// why: "npm run dev:web" serves the page with hot reload and forwards the API to a running flex-patchbay
const DEV_PROXY_PORT = process.env.FLEX_PATCHBAY_PORT ?? "4180";
const WEB_ROOT = fileURLToPath(new URL("./src/web", import.meta.url));

const viteConfig = defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": WEB_ROOT },
  },
  server: {
    proxy: {
      "/api": `http://127.0.0.1:${DEV_PROXY_PORT}`,
      "/v1": `http://127.0.0.1:${DEV_PROXY_PORT}`,
    },
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});

export default viteConfig;
