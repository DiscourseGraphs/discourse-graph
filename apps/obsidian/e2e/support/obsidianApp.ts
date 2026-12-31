import { env as runtime } from "node:process";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { App, TFile } from "obsidian";
import { chromium, errors, type Browser, type Page } from "playwright/test";
import { createLauncher } from "./environment";
import { activeRun } from "./guards";

export const WINDOW_SIZE = { width: 1280, height: 800 };
const START_TIMEOUT_MS = 60_000;

export type VaultFiles = Record<string, string>;

export type ObsidianApp = {
  page: Page;
  vaultPath: string;
  consoleErrors: string[];
  pluginErrors: string[];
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
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Obsidian exited early with ${child.signalCode ?? child.exitCode}.`,
      );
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
  child.kill();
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
export const waitForIndex = async (page: Page): Promise<void> => {
  await page
    .waitForFunction(
      () => {
        type Datacore = {
          core: {
            initialized: boolean;
            reload: (file: TFile) => Promise<void>;
          };
          api: { page: (path: string) => unknown };
        };
        const { app } = window as unknown as {
          app: App & { plugins: { plugins: { datacore?: Datacore } } };
        };
        const datacore = app.plugins.plugins.datacore;
        if (!datacore?.core?.initialized) return false;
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
    )
    .catch((error: unknown) => {
      if (error instanceof errors.TimeoutError)
        throw new Error("Datacore did not load and index the vault in time.", {
          cause: error,
        });
      throw error;
    });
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
  const vaultPath =
    existingVault ?? fs.mkdtempSync(path.join(os.tmpdir(), "dg-e2e-vault-"));
  let profile: string | undefined;
  let child: ChildProcess | undefined;
  let browser: Browser | undefined;
  const close = async ({ keepVault = false } = {}): Promise<void> => {
    await browser?.close().catch(() => undefined);
    try {
      if (child?.pid) await stopProcess(child);
      if (profile) await removeDir(profile);
      if (!keepVault) await removeDir(vaultPath);
    } catch (error) {
      console.error("Check retained Obsidian paths", vaultPath, profile);
      throw error;
    }
  };
  try {
    const launcher = await createLauncher();
    const apps = JSON.parse(runtime.DG_E2E_APPS!) as Record<
      string,
      [string, string]
    >;
    const [appVersion, installerVersion] = apps[obsidianVersion]!;
    const executable = await launcher.downloadInstaller(installerVersion);
    if (!existingVault) writeVault(vaultPath, files);
    await launcher.setupVault({
      vault: vaultPath,
      plugins: [
        { path: runtime.DG_E2E_DATACORE!, enabled: pluginEnabled },
        {
          path: pluginVersion
            ? runtime.DG_E2E_BASELINE!
            : process.env.DG_PLUGIN_DIR!,
          enabled: pluginEnabled,
        },
      ],
    });
    // The launcher allocates its own folder before setup can fail.
    profile = fs.mkdtempSync(path.join(os.tmpdir(), "dg-profile-"));
    const tmp = runtime.TMPDIR;
    runtime.TMPDIR = profile;
    let configDir: string;
    try {
      configDir = await launcher.setupConfigDir({
        appVersion,
        installerVersion,
        vault: vaultPath,
        ...(restrictedMode
          ? { localStorage: { "enable-plugin-$vaultId": "false" } }
          : {}),
      });
    } finally {
      if (tmp === undefined) delete runtime.TMPDIR;
      else runtime.TMPDIR = tmp;
    }
    setWindowSize(configDir);

    // XDG defaults resolve under the private home. Keep the CLI socket private too.
    const { PATH, DISPLAY, LANG } = runtime;
    const env = {
      PATH,
      DISPLAY,
      LANG,
      HOME: configDir,
      XDG_RUNTIME_DIR: configDir,
      TMPDIR: "/tmp",
    };
    activeRun();
    child = spawn(
      executable,
      [
        `--user-data-dir=${configDir}`,
        "--remote-debugging-port=0",
        // Limit Chromium host lookups to local connections and canvas icons.
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE cdn.tldraw.com, EXCLUDE 127.0.0.1",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--force-device-scale-factor=1",
        "--no-sandbox",
        "--password-store=basic",
      ],
      { stdio: "ignore", env },
    );

    const exited = new Promise<number | null>((resolve) =>
      child!.once("exit", resolve),
    );
    await once(child, "spawn");
    const port = await waitForDebuggingPort(configDir, child);

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
      artifactsDir: configDir,
    });

    const context = browser.contexts()[0];
    if (!context) throw new Error(`Obsidian opened no window.`);
    const page = context.pages()[0] ?? (await context.waitForEvent("page"));

    const consoleErrors: string[] = [];
    const pluginErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => {
      const stack = error.stack ?? String(error);
      consoleErrors.push(stack);
      // Only the throwing frame identifies the owner. Host and dependency errors stay attached.
      if (
        stack
          .split("\n")
          .find((line) => /^\s*at /.test(line))
          ?.includes("plugin:discourse-graphs:")
      )
        pluginErrors.push(stack);
    });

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
    return { page, vaultPath, consoleErrors, pluginErrors, exited, close };
  } catch (error) {
    await close();
    throw error;
  }
};
