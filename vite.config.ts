import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

// why: "npm run dev:web" serves the page with hot reload and forwards the API to a running flex-patchbay
const DEV_PROXY_PORT = process.env.FLEX_PATCHBAY_PORT ?? "4180";
const DEV_PROXY_ORIGIN = `http://127.0.0.1:${DEV_PROXY_PORT}`;
// why: the page's own modules live in src/web/api/, so /api/api.client.ts would reach the proxy and get 404; API routes never end in a source extension
const SOURCE_MODULE = /\.[cm]?[jt]sx?$/;
// why: the access guard accepts only its own Host and Origin, so the dev server forwards its own page as if it came from flex-patchbay; any other Origin passes unchanged and is refused
const DEV_PROXY_TARGET: ProxyOptions = {
  target: DEV_PROXY_ORIGIN,
  changeOrigin: true,
  bypass: (incoming) => {
    const pathname = new URL(incoming.url ?? "/", "http://vite.invalid").pathname;
    const viteUrl = SOURCE_MODULE.test(pathname) ? incoming.url : undefined;

    return viteUrl;
  },
  configure: (proxy) => {
    proxy.on("proxyReq", (proxyRequest, incoming) => {
      const isOwnPage = incoming.headers.origin === `http://${incoming.headers.host}`;

      if (isOwnPage) {
        proxyRequest.setHeader("origin", DEV_PROXY_ORIGIN);
      }
    });
  },
};
const WEB_ROOT = fileURLToPath(new URL("./src/web", import.meta.url));

const viteConfig = defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": WEB_ROOT },
  },
  server: {
    proxy: {
      "/api": DEV_PROXY_TARGET,
      "/v1": DEV_PROXY_TARGET,
    },
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});

export default viteConfig;
