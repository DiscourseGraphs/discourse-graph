import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  APP_ROOT,
  createLauncher,
  DATACORE,
  getObsidianVersions,
  LAST_RELEASE,
  PLUGIN_ID,
} from "./environment";
import { stagePlugin } from "./guards";

const checkDesktop = (): void => {
  if (
    process.platform !== "linux" &&
    process.env.DG_ALLOW_OPEN_OBSIDIAN !== "1"
  ) {
    const list =
      process.platform === "win32"
        ? execFileSync("tasklist", ["/FO", "CSV", "/NH"])
        : execFileSync("ps", ["-ax", "-o", "comm="]);
    if (/(?:^|[/"])Obsidian(?:\.exe)?(?="|$)/im.test(list.toString()))
      throw new Error(
        "Quit Obsidian before testing or set DG_ALLOW_OPEN_OBSIDIAN=1 to override.",
      );
  }
  // Use the recorder from this Playwright installation, including custom caches.
  const load = createRequire(require.resolve("playwright/package.json"));
  const { registry } = load("playwright-core/lib/coreBundle") as {
    registry: {
      registry: { findExecutable(name: string): { executablePath(): string } };
    };
  };
  if (
    spawnSync(registry.registry.findExecutable("ffmpeg").executablePath(), [
      "-version",
    ]).status !== 0
  )
    throw new Error(
      "Install the recorder with pnpm --filter @discourse-graphs/obsidian exec playwright install ffmpeg.",
    );
};

const globalSetup = async (): Promise<() => void> => {
  checkDesktop();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dg-build-"));
  const cleanup = (): void => fs.rmSync(temp, { recursive: true, force: true });
  try {
    const version = process.env.DG_PLUGIN_VERSION;
    if (!version) {
      const source = process.env.DG_PLUGIN_DIR || path.join(temp, "dist");
      if (!process.env.DG_PLUGIN_DIR)
        execFileSync(
          process.execPath,
          [require.resolve("tsx/cli"), "e2e/build.ts", source],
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
      const target = path.join(temp, "plugin");
      stagePlugin(source, target);
      process.env.DG_PLUGIN_DIR = target;
    }
    const launcher = await createLauncher();
    for (const name of getObsidianVersions()) {
      const [app, installer] = await launcher.resolveVersion(name, "latest");
      await launcher.downloadApp(app);
      await launcher.downloadInstaller(installer);
    }
    await launcher.downloadPlugins([
      DATACORE,
      { id: PLUGIN_ID, version: LAST_RELEASE },
      ...(version ? [{ id: PLUGIN_ID, version }] : []),
    ]);
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
};
export default globalSetup;
