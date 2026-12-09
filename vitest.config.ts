import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./vitest.setup.ts"],
    // Agent worktrees under .claude/ hold full copies of the repo.
    exclude: [...configDefaults.exclude, ".claude/**", "dist-desktop/**", "e2e/**"],
    // Coverage gate (R4) on the server + shared security code:
    // `npm run test:coverage` fails below these floors. They start just
    // under the measured level. Ratchet them up as coverage grows; never
    // lower them. `src/**` and the Electron shell are exercised by unit +
    // Playwright tests but are not gated here yet (report-only follow-up).
    coverage: {
      provider: "v8",
      include: ["server/**/*.ts", "shared/**/*.ts", "shared/**/*.cjs"],
      exclude: ["**/*.test.ts", "**/*.d.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { statements: 65, branches: 50, functions: 70, lines: 68 },
    },
  },
});
