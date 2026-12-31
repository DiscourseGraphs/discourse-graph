import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { App, TFile } from "obsidian";
import { chromium, type Browser, type Page } from "playwright/test";
import { createLauncher, DATACORE, PLUGIN_ID } from "./environment";

export const WINDOW_SIZE = { width: 1280, height: 800 };
const START_TIMEOUT_MS = 60_000;

export type VaultFiles = Record<string, string>;

export type ObsidianApp = {
  page: Page;
  vaultPath: string;
  consoleErrors: string[];
  /** Resolves when the app has quit, by itself or because a test stopped it. */
  exited: Promise<number | null>;
  close: (options?: { keepVault?: boolean }) => Promise<void>;
};

export type LaunchOptions = {
  obsidianVersion: string;
  files: VaultFiles;
  /** Opens a vault that is there already, as it is, instead of a new one. */
  existingVault?: string;
  /** A released version of the plugin, such as "1.9.0", instead of the tested one. */
  pluginVersion?: string;
  /** False leaves the plugin installed but off, as after a first download. */
  pluginEnabled: boolean;
  /** True starts in Obsidian's restricted mode, where no community plugin runs. */
  restrictedMode: boolean;
};

const writeVault = (vaultPath: string, files: VaultFiles): void => {
  const settings: VaultFiles = {
    ".obsidian/app.json": JSON.stringify({
      // Obsidian 1.16 opens settings in a second window by default, which the
      // recording of the main window would miss.
      settingsPopoutWindow: false,
    }),
    // Native menus are drawn by the operating system, where no test can click.
    ".obsidian/appearance.json": JSON.stringify({
      nativeMenus: false,
      theme: "moonstone",
    }),
  };
  for (const [name, content] of Object.entries({ ...settings, ...files })) {
    const filePath = path.join(vaultPath, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
};

const setWindowSize = (configDir: string): void => {
  const { vaults } = JSON.parse(
    fs.readFileSync(path.join(configDir, "obsidian.json"), "utf8"),
  ) as { vaults: Record<string, unknown> };
  for (const vaultId of Object.keys(vaults)) {
    fs.writeFileSync(
      path.join(configDir, `${vaultId}.json`),
      JSON.stringify({ x: 40, y: 40, ...WINDOW_SIZE, isMaximized: false }),
    );
  }
};

const waitForDebuggingPort = async (
  configDir: string,
  child: ChildProcess,
): Promise<number> => {
  const portFile = path.join(configDir, "DevToolsActivePort");
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Obsidian exited early with code ${child.exitCode}.`);
    }
    const [port, target] = fs.existsSync(portFile)
      ? fs.readFileSync(portFile, "utf8").split("\n")
      : [];
    if (port && target) return Number(port);
    await delay(50);
  }
  throw new Error(`Obsidian did not open its debugging port in time.`);
};

const stopProcess = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  if (process.platform === "win32" && child.pid) {
    // Killing only the main process can leave Obsidian's renderers running.
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      child.kill();
    }
  } else {
    child.kill();
  }
  await Promise.race([exited, delay(10_000)]);
  if (child.exitCode === null && child.signalCode === null)
    throw new Error(
      "Obsidian is still running. Its temporary files were kept.",
    );
};

/**
 * Waits until Datacore, which the plugin searches with, knows every note.
 * Datacore 0.1.29 can read a new note before Obsidian has, fail, and never try
 * again, so a note it dropped is handed to it once more.
 */
const waitForIndex = async (page: Page): Promise<void> => {
  await page.waitForFunction(
    () => {
      type Datacore = {
        core: { initialized: boolean; reload: (file: TFile) => Promise<void> };
        api: { page: (path: string) => unknown };
      };
      const { app } = window as unknown as {
        app: App & { plugins: { plugins: { datacore?: Datacore } } };
      };
      const datacore = app.plugins.plugins.datacore;
      if (!datacore) return true;
      if (!datacore.core.initialized) return false;
      const missing = app.vault
        .getMarkdownFiles()
        .filter((file) => !datacore.api.page(file.path));
      for (const file of missing)
        if (app.metadataCache.getFileCache(file))
          datacore.core.reload(file).catch(() => undefined);
      return missing.length === 0;
    },
    null,
    { timeout: START_TIMEOUT_MS, polling: 250 },
  );
};

const removeDir = (dir: string): Promise<void> =>
  fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });

export const launchObsidian = async ({
  obsidianVersion,
  files,
  existingVault,
  pluginVersion,
  pluginEnabled,
  restrictedMode,
}: LaunchOptions): Promise<ObsidianApp> => {
  const launcher = await createLauncher();
  const [appVersion, installerVersion] = await launcher.resolveVersion(
    obsidianVersion,
    "latest",
  );
  const executable = await launcher.downloadInstaller(installerVersion);

  const vaultPath =
    existingVault ?? fs.mkdtempSync(path.join(os.tmpdir(), "dg-e2e-vault-"));
  if (!existingVault) writeVault(vaultPath, files);
  const version = pluginVersion || process.env.DG_PLUGIN_VERSION;
  const enabled = pluginEnabled;
  await launcher.setupVault({
    vault: vaultPath,
    plugins: [
      { ...DATACORE, enabled },
      version
        ? { id: PLUGIN_ID, version, enabled }
        : { path: process.env.DG_PLUGIN_DIR!, enabled },
    ],
  });
  const configDir = await launcher.setupConfigDir({
    appVersion,
    installerVersion,
    vault: vaultPath,
    ...(restrictedMode
      ? { localStorage: { "enable-plugin-$vaultId": "false" } }
      : {}),
  });
  setWindowSize(configDir);

  const env = { ...process.env };
  if (process.platform === "linux") {
    // Preserve the display connection before moving the CLI socket and link handlers.
    if (
      env.WAYLAND_DISPLAY &&
      !path.isAbsolute(env.WAYLAND_DISPLAY) &&
      env.XDG_RUNTIME_DIR
    )
      env.WAYLAND_DISPLAY = path.join(env.XDG_RUNTIME_DIR, env.WAYLAND_DISPLAY);
    env.XAUTHORITY ??= path.join(os.homedir(), ".Xauthority");
    delete env.DBUS_SESSION_BUS_ADDRESS;
    env.HOME = configDir;
    for (const key of ["CONFIG", "DATA", "CACHE", "STATE", "RUNTIME"]) {
      const dir = path.join(configDir, key);
      fs.mkdirSync(dir, { mode: 0o700 });
      env[key === "RUNTIME" ? "XDG_RUNTIME_DIR" : `XDG_${key}_HOME`] = dir;
    }
  }
  const child = spawn(
    executable,
    [
      `--user-data-dir=${configDir}`,
      "--remote-debugging-port=0",
      // Limit Chromium host lookups to local connections and canvas icons.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE cdn.tldraw.com, EXCLUDE 127.0.0.1",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--force-device-scale-factor=1",
      ...(process.platform === "linux"
        ? ["--no-sandbox", "--password-store=basic"]
        : []),
      ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
    ],
    { stdio: "ignore", env },
  );

  const exited = new Promise<number | null>((resolve) =>
    child.once("exit", resolve),
  );

  let browser: Browser | undefined;
  const close = async ({ keepVault = false } = {}): Promise<void> => {
    await browser?.close().catch(() => undefined);
    await stopProcess(child);
    await removeDir(configDir);
    if (!keepVault) await removeDir(vaultPath);
  };

  try {
    const port = await waitForDebuggingPort(configDir, child);

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

    const context = browser.contexts()[0];
    if (!context) throw new Error(`Obsidian opened no window.`);
    const page = context.pages()[0] ?? (await context.waitForEvent("page"));

    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) =>
      consoleErrors.push(error.stack ?? String(error)),
    );

    // Quitting asks "leave the page?" for a moment. Playwright answers by itself,
    // but fails the test when the window is gone before its answer arrives.
    page.on("dialog", (dialog) => {
      void (
        dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()
      ).catch(() => undefined);
    });

    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            app?: { workspace?: { layoutReady?: boolean } };
          }
        ).app?.workspace?.layoutReady,
      null,
      { timeout: START_TIMEOUT_MS },
    );
    if (pluginEnabled && !restrictedMode) await waitForIndex(page);
    return { page, vaultPath, consoleErrors, exited, close };
  } catch (error) {
    await close();
    throw error;
  }
};
