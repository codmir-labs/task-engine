import { defineConfig } from "vitest/config";

// Standalone: no monorepo aliases.
export default defineConfig({
  test: {
    globals: true,
  },
});
