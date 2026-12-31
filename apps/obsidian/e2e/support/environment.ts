import os from "node:os";
import path from "node:path";

export const APP_ROOT = path.resolve(__dirname, "../..");
export const PLUGIN_ID = "discourse-graphs";

/** The oldest public installer that satisfies `minAppVersion` in manifest.json. */
const OLDEST_OBSIDIAN = "1.7.4";

export const DATACORE = { id: "datacore", version: "0.1.29" };

const CACHE_DIR = path.resolve(
  process.env.OBSIDIAN_CACHE ?? path.join(os.homedir(), ".obsidian-cache"),
);

export const getObsidianVersions = (): string[] =>
  (process.env.OBSIDIAN_VERSIONS ?? `${OLDEST_OBSIDIAN} latest`)
    .split(/[\s,]+/)
    .filter(Boolean);

export const LAST_RELEASE = process.env.DG_LAST_RELEASE ?? "1.9.0";

export const keepsEveryTrace = (): boolean =>
  process.env.E2E_TRACES !== "failures";

/** Load the desktop launcher only when running the suite. */
export const createLauncher = async () => {
  const { default: ObsidianLauncher } = await import("obsidian-launcher");
  return new ObsidianLauncher({ cacheDir: CACHE_DIR });
};
