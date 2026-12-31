import { spawnSync } from "node:child_process";
import path from "node:path";
import {
  APP_ROOT,
  createLauncher,
  DATACORE,
  getObsidianVersions,
  getReleasedPluginVersion,
  LAST_RELEASE,
  PLUGIN_ID,
  type Launcher,
} from "./environment";

const buildPlugin = (): void => {
  const result = spawnSync(
    process.execPath,
    [require.resolve("tsx/cli"), path.join("scripts", "build.ts")],
    {
      cwd: APP_ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "production",
        // Set to empty, not deleted: the build loads .env, which would restore
        // a deleted value and copy this build into the developer's own vault.
        OBSIDIAN_PLUGIN_PATH: "",
        SUPABASE_USE_DB: "none",
        SUPABASE_URL: "",
        SUPABASE_PUBLISHABLE_KEY: "",
        NEXT_API_ROOT: "",
      },
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `Building the plugin failed:\n${result.stdout}\n${result.stderr}`,
    );
  }
};

const downloadObsidian = async (launcher: Launcher): Promise<void> => {
  for (const version of getObsidianVersions()) {
    const [app, installer] = await launcher.resolveVersion(version, "latest");
    await launcher.downloadApp(app);
    await launcher.downloadInstaller(installer);
  }
};

const globalSetup = async (): Promise<void> => {
  const launcher = await createLauncher();
  const releasedVersion = getReleasedPluginVersion();

  await downloadObsidian(launcher);
  await launcher.downloadPlugins([
    DATACORE,
    { id: PLUGIN_ID, version: LAST_RELEASE },
    ...(releasedVersion ? [{ id: PLUGIN_ID, version: releasedVersion }] : []),
  ]);
  if (!releasedVersion && !process.env.DG_PLUGIN_DIR) buildPlugin();
};

export default globalSetup;
