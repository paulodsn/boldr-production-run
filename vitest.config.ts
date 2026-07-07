import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "#root": path.resolve(__dirname, "src"),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      all: true,
      include: ["src/**/*.ts"],
      provider: "istanbul",
      exclude: [""],
    },
  },
});
