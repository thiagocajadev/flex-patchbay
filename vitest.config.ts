import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const WEB_ROOT = fileURLToPath(new URL("./src/web", import.meta.url));

const vitestConfig = defineConfig({
  resolve: {
    alias: { "@": WEB_ROOT },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

export default vitestConfig;
