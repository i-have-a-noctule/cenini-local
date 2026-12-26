// Mutation testing for the nightly review (.github/workflows/mutation-qa.yml, scripts/mutation/).
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: "vitest",
  // pnpm hides the runner from Stryker's plugin discovery, so name it.
  plugins: ["@stryker-mutator/vitest-runner"],
  mutate: ["src/**/*.ts", "!src/**/*.test.ts", "!src/**/*.d.ts"],
  reporters: ["json", "progress"],
  // Only mutants of changed code, or covered by changed tests, run again.
  incremental: true,
  incrementalFile: "reports/stryker-incremental.json",
  // In place: the tests read packages/core fixtures by a path relative to the repo, which a
  // sandbox copy breaks. The workflow runs it on a throwaway checkout.
  inPlace: true,
};
