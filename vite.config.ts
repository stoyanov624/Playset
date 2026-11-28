/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// The test setup for the node and client projects. The web client is built by its own config
// (vite.client.config.ts).
export default defineConfig({
  test: {
    globals: true,
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: ["src/**/*.test.ts", "test/**/*.test.ts"],
          exclude: ["test/web/client/**"],
          environment: "node",
        },
      },
      {
        extends: true,
        test: {
          name: "client",
          include: ["test/web/client/**/*.test.{ts,tsx}"],
          environment: "jsdom",
          setupFiles: ["test/web/client/setup.ts"],
        },
      },
    ],
  },
});
