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

export const getReleasedPluginVersion = (): string | undefined =>
  process.env.DG_PLUGIN_VERSION || undefined;

export const LAST_RELEASE = process.env.DG_LAST_RELEASE ?? "1.9.0";

export const getPluginDir = (): string =>
  path.resolve(process.env.DG_PLUGIN_DIR ?? path.join(APP_ROOT, "dist"));

export const keepsEveryTrace = (): boolean =>
  process.env.E2E_TRACES !== "failures";

/** Imported on demand because the package only ships as an ES module. */
export const createLauncher = async () => {
  const { default: ObsidianLauncher } = await import("obsidian-launcher");
  return new ObsidianLauncher({ cacheDir: CACHE_DIR });
};

export type Launcher = Awaited<ReturnType<typeof createLauncher>>;
