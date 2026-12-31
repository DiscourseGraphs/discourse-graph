import { spawnSync } from "node:child_process";
import path from "node:path";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
if (args.some((arg) => /^(--output|--config|-c|--reporter)(=|$)/.test(arg)))
  throw new Error(
    "Use DG_E2E_RESULTS for output. Playwright output, config and reporter overrides are disabled.",
  );
delete process.env.TEST_WORKER_INDEX;
const build = args.indexOf("--build");
if (build !== -1) {
  const folder = args.splice(build, 2)[1];
  if (!folder || folder.startsWith("-"))
    throw new Error(
      "Give --build the folder containing main.js and manifest.json.",
    );
  // pnpm runs in this package even when invoked from the repository root.
  process.env.DG_PLUGIN_DIR = path.resolve(
    process.env.INIT_CWD ?? process.cwd(),
    folder,
  );
}
const evergreen = args.indexOf("--evergreen");
if (evergreen !== -1)
  args.splice(evergreen, 1, "--grep-invert", "@follows-the-design");

const cli = path.join(
  path.dirname(require.resolve("playwright/package.json")),
  "cli.js",
);
const result = spawnSync(
  process.execPath,
  [cli, "test", "--config", "e2e/playwright.config.ts", ...args],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
