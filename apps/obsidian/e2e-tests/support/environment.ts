import os from "node:os";
import path from "node:path";

export const APP_ROOT = path.resolve(__dirname, "../..");
export const PLUGIN_ID = "discourse-graphs";

/** The oldest public installer that satisfies `minAppVersion` in manifest.json. */
const OLDEST_OBSIDIAN = "1.7.4";

export const DATACORE = { id: "datacore", version: "0.1.29" };

export const getObsidianVersions = (): string[] =>
  (process.env.OBSIDIAN_VERSIONS ?? `${OLDEST_OBSIDIAN} latest`)
    .split(/[\s,]+/)
    .filter(Boolean);

export const LAST_RELEASE = process.env.DG_LAST_RELEASE ?? "1.9.0";

export const keepsEveryTrace = (): boolean =>
  process.env.E2E_TRACES !== "failures";

export const createLauncher = async () => {
  // The launcher imports ancestor .env files, which can redirect Playwright reports.
  const before = { ...process.env };
  const { default: ObsidianLauncher } = await import(
    "obsidian-launcher"
  ).finally(() => {
    for (const name of Object.keys(process.env))
      if (before[name] === undefined) delete process.env[name];
    Object.assign(process.env, before);
  });
  return new ObsidianLauncher({
    cacheDir: path.join(os.homedir(), ".obsidian-cache"),
  });
};
