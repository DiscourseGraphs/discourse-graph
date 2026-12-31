import path from "node:path";
import { defineConfig, type ReporterDescription } from "playwright/test";
import { getObsidianVersions, keepsEveryTrace } from "./support/environment";
import type { ObsidianOptions } from "./support/fixtures";

const resultsDir = process.env.DG_E2E_RUN;
if (process.platform !== "linux" || !resultsDir)
  throw new Error(
    "Use pnpm --filter @discourse-graphs/obsidian test:e2e to run these tests.",
  );

const reporter: ReporterDescription[] = [
  ["list"],
  ["json", { outputFile: path.join(resultsDir, "results.json") }],
];
// The HTML report holds a second copy of every file.
if (keepsEveryTrace())
  reporter.push([
    "html",
    { outputFolder: path.join(resultsDir, "report"), open: "never" },
  ]);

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
  reporter,
  projects: getObsidianVersions().map((obsidianVersion) => ({
    name: `obsidian-${obsidianVersion}`,
    use: { obsidianVersion, actionTimeout: 20_000 },
  })),
});
