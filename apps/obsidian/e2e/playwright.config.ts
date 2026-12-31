import { reserveResults } from "./support/guards";
import path from "node:path";
import { defineConfig, type ReporterDescription } from "playwright/test";
import { getObsidianVersions, keepsEveryTrace } from "./support/environment";
import type { ObsidianOptions } from "./support/fixtures";

if (process.env.DG_PLUGIN_VERSION && process.env.DG_PLUGIN_DIR)
  throw new Error(
    "Choose either DG_PLUGIN_VERSION or a build folder (--build or DG_PLUGIN_DIR). They cannot be used together.",
  );

if (
  process.env.PLAYWRIGHT_HTML_OUTPUT_DIR !== undefined ||
  process.env.PLAYWRIGHT_HTML_REPORT !== undefined
)
  throw new Error(
    "Unset PLAYWRIGHT_HTML_OUTPUT_DIR and PLAYWRIGHT_HTML_REPORT before running.",
  );
// Workers reload the config after the parent has claimed its directory.
if (process.env.TEST_WORKER_INDEX === undefined) {
  process.env.DG_E2E_RESULTS = reserveResults(process.env.DG_E2E_RESULTS);
  console.log("Results", process.env.DG_E2E_RESULTS);
}
const resultsDir = process.env.DG_E2E_RESULTS!;

export default defineConfig<ObsidianOptions>({
  testDir: path.join(__dirname, "tests"),
  outputDir: path.join(resultsDir, "artifacts"),
  globalSetup: path.join(__dirname, "support/globalSetup.ts"),
  // Every test starts its own Obsidian, so more workers means more app windows.
  workers: Number(process.env.E2E_WORKERS ?? 2),
  fullyParallel: true,
  forbidOnly: true,
  timeout: 180_000,
  globalTimeout: 45 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(resultsDir, "results.json") }],
    // The HTML report holds a second copy of every file.
    ...(keepsEveryTrace()
      ? [
          [
            "html",
            { outputFolder: path.join(resultsDir, "report"), open: "never" },
          ] as const,
        ]
      : []),
  ] as ReporterDescription[],
  projects: getObsidianVersions().map((obsidianVersion) => ({
    name: `obsidian-${obsidianVersion}`,
    use: { obsidianVersion, actionTimeout: 20_000 },
  })),
});
