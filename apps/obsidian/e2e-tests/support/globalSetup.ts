import { env as runtime } from "node:process";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  APP_ROOT,
  createLauncher,
  DATACORE,
  getObsidianVersions,
  LAST_RELEASE,
  PLUGIN_ID,
} from "./environment";
import { activeRun, stagePlugin } from "./guards";

const globalSetup = async (): Promise<() => void> => {
  const temp = path.join(activeRun().temp, "build");
  fs.mkdirSync(temp);
  const cleanup = (): void => fs.rmSync(temp, { recursive: true, force: true });
  try {
    const version = process.env.DG_PLUGIN_VERSION;
    const launcher = await createLauncher();
    const apps: Record<string, string[]> = {};
    for (const name of getObsidianVersions()) {
      const [app, installer] = await launcher.resolveVersion(name, "latest");
      await launcher.downloadApp(app);
      await launcher.downloadInstaller(installer);
      apps[name] = [app, installer];
    }
    runtime.DG_E2E_APPS = JSON.stringify(apps);
    const download = async (
      plugin: { id: string; version: string },
      target: string,
    ): Promise<string> => {
      const [downloaded] = await launcher.downloadPlugins([plugin]);
      const actual = stagePlugin({
        source: downloaded!.path,
        target,
        id: plugin.id,
        downloaded: true,
      });
      if (plugin.version !== "latest" && actual !== plugin.version)
        throw new Error(
          `Expected ${plugin.id} ${plugin.version}, but the cached manifest reports ${actual}.`,
        );
      return actual;
    };
    const datacore = path.join(temp, "datacore");
    const baseline = path.join(temp, "baseline");
    runtime.DG_E2E_DATACORE = datacore;
    runtime.DG_E2E_BASELINE = baseline;
    const target = path.join(temp, "plugin");
    const dataVersion = await download(DATACORE, datacore);
    const baseVersion = await download(
      { id: PLUGIN_ID, version: LAST_RELEASE },
      baseline,
    );
    let tested: string;
    if (version) {
      tested = await download({ id: PLUGIN_ID, version }, target);
      if (tested === baseVersion) runtime.DG_E2E_SAME_RELEASE = "1";
    } else {
      const source = process.env.DG_PLUGIN_DIR || path.join(temp, "dist");
      if (!process.env.DG_PLUGIN_DIR)
        execFileSync(
          process.execPath,
          ["--import", "tsx", "e2e-tests/build.ts", source],
          {
            cwd: APP_ROOT,
            // Empty values keep dotenv from restoring the developer's vault mirror.
            env: {
              ...process.env,
              NODE_ENV: "production",
              OBSIDIAN_PLUGIN_PATH: "",
              SUPABASE_USE_DB: "none",
              SUPABASE_URL: "",
              SUPABASE_PUBLISHABLE_KEY: "",
              NEXT_API_ROOT: "",
            },
          },
        );
      tested = stagePlugin({ source, target });
    }
    process.env.DG_PLUGIN_DIR = target;
    fs.writeFileSync(
      path.join(activeRun().root, "versions.json"),
      JSON.stringify(
        { apps, datacore: dataVersion, baseline: baseVersion, tested },
        null,
        2,
      ),
    );
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
};
export default globalSetup;
