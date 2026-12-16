import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Tests never launch the real Chrome by accident: a premium render falls back to claro unless a test
    // passes its own screenshot function (one test uses the local Chrome on purpose).
    env: { CHROME_PATH: "/nonexistent/chrome-for-tests" },
    // Carousel tests render real PNGs with resvg; with ~100 files in parallel some exceed the 5 s default.
    testTimeout: 30_000,
  },
});
