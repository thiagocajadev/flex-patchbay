import { defineConfig } from "vitest/config";

const vitestConfig = defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

export default vitestConfig;
