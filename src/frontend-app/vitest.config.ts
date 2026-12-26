import { defineConfig } from "vitest/config";

// Deliberately separate from vite.config.ts: that config's rollupOptions
// (multi-entry app.js/app-template.html output naming) are build-specific
// and have no bearing on running tests.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
    testTimeout: 15000,
  },
});
