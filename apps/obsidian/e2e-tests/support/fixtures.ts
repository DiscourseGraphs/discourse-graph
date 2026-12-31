import fs from "node:fs";
import {
  expect,
  test as base,
  type Page,
  type TestInfo,
} from "playwright/test";
import {
  launchObsidian,
  WINDOW_SIZE,
  type LaunchOptions,
  type ObsidianApp,
  type VaultFiles,
} from "./obsidianApp";
import { keepsEveryTrace } from "./environment";

export { expect } from "playwright/test";

export type ObsidianOptions = {
  obsidianVersion: string;
  /** Notes and config files the vault holds before Obsidian opens it. */
  vaultFiles: VaultFiles;
  /** Opens the vault with a released plugin first, instead of the tested one. */
  baseline: boolean;
  pluginEnabled: boolean;
  restrictedMode: boolean;
};

/** Every Obsidian a test opened. The last one is what captions are drawn on. */
type Session = {
  apps: RecordedApp[];
  open: (files: VaultFiles, options?: OpenOptions) => Promise<RecordedApp>;
};

type OpenOptions = Pick<LaunchOptions, "existingVault" | "baseline">;

type RecordedApp = ObsidianApp & {
  /** Saves the video and trace, then quits. Safe to call more than once. */
  finish: (options?: { keepVault?: boolean }) => Promise<void>;
};

type Fixtures = {
  session: Session;
  obsidian: RecordedApp;
  page: Page;
  /** Closes the open vault and starts Obsidian again on another new vault. */
  openAnotherVault: (files: VaultFiles) => Promise<RecordedApp>;
  /** Quits Obsidian and starts it again on the same vault. */
  reopenVault: (
    options?: Pick<LaunchOptions, "baseline">,
  ) => Promise<RecordedApp>;
  /** A named step that is also captioned in the video. */
  step: (title: string, body: () => void | Promise<void>) => Promise<void>;
};

const checkErrors = (apps: RecordedApp[]): void => {
  // Only the throwing frame identifies the owner.
  const errors = apps.flatMap((app) => app.pageErrors);
  expect(
    errors.filter((stack) =>
      stack
        .split("\n")
        .find((line) => /^\s*at /.test(line))
        ?.includes("plugin:discourse-graphs:"),
    ),
    "Uncaught Discourse Graphs errors",
  ).toEqual([]);
};

const CAPTION_STYLE =
  "position:fixed;top:6px;left:50%;transform:translateX(-50%);padding:6px 16px;" +
  "border-radius:8px;background:#1f2430;color:#fff;font:600 17px sans-serif;" +
  "white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,.35)";

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const startRecording = async (
  { page }: ObsidianApp,
  videoPath: string,
): Promise<void> => {
  await page.screencast.start({ path: videoPath, size: WINDOW_SIZE });
  await page.screencast.showActions({ position: "bottom" });
  // After the screencast: whichever starts first sets the frame size, and
  // tracing would shrink the video to 800 pixels wide.
  await page
    .context()
    .tracing.start({ screenshots: true, snapshots: true, sources: true });
};

const record = async (
  app: ObsidianApp,
  { testInfo, suffix }: { testInfo: TestInfo; suffix: string },
): Promise<RecordedApp> => {
  const videoPath = testInfo.outputPath(`video${suffix}.webm`);
  const tracePath = testInfo.outputPath(`trace${suffix}.zip`);
  const errorPath = testInfo.outputPath(`console-errors${suffix}.txt`);
  await startRecording(app, videoPath);

  const attach = (name: string, path: string, contentType: string): void => {
    if (fs.existsSync(path))
      testInfo.attachments.push({ name, path, contentType });
  };
  let finished = false;
  const finish = async ({ keepVault = false } = {}): Promise<void> => {
    if (finished) return;
    finished = true;
    let recorded = false;
    try {
      // The app may have quit by itself, which ends the video too.
      await app.page.screencast.stop().catch(() => undefined);
      attach("video", videoPath, "video/webm");
      const keepTrace = keepsEveryTrace() || testInfo.error !== undefined;
      await app.page
        .context()
        .tracing.stop(keepTrace ? { path: tracePath } : undefined)
        .catch(() => undefined);
      if (keepTrace) attach("trace", tracePath, "application/zip");
      if (app.consoleErrors.length > 0) {
        fs.writeFileSync(errorPath, app.consoleErrors.join("\n\n"));
        attach("console errors", errorPath, "text/plain");
      }
      recorded = true;
    } finally {
      await app.close({ keepVault: recorded && keepVault });
    }
  };
  return { ...app, finish };
};

// --evergreen excludes these design-specific workflows, including their disk checks.
export const FOLLOWS_DESIGN = { tag: "@follows-the-design" };

export const test = base.extend<Fixtures & ObsidianOptions>({
  obsidianVersion: ["latest", { option: true }],
  vaultFiles: [{}, { option: true }],
  baseline: [false, { option: true }],
  pluginEnabled: [true, { option: true }],
  restrictedMode: [false, { option: true }],

  session: async (
    { obsidianVersion, pluginEnabled, restrictedMode },
    provide,
    testInfo,
  ) => {
    const apps: RecordedApp[] = [];
    const open = async (
      files: VaultFiles,
      options: OpenOptions = {},
    ): Promise<RecordedApp> => {
      const app = await launchObsidian({
        obsidianVersion,
        files,
        pluginEnabled,
        restrictedMode,
        ...options,
      });
      const suffix = apps.length > 0 ? `-${apps.length + 1}` : "";
      try {
        const recorded = await record(app, { testInfo, suffix });
        apps.push(recorded);
        return recorded;
      } catch (error) {
        await app.close();
        throw error;
      }
    };
    await provide({ apps, open });
    for (const app of apps) await app.finish();
    if (!testInfo.error) checkErrors(apps);
  },

  obsidian: async ({ session, vaultFiles, baseline }, provide) => {
    await provide(await session.open(vaultFiles, { baseline }));
  },

  page: async ({ obsidian }, provide) => {
    await provide(obsidian.page);
  },

  openAnotherVault: async ({ session }, provide) => {
    await provide(async (files) => {
      await session.apps.at(-1)?.finish();
      return session.open(files);
    });
  },

  reopenVault: async ({ session }, provide) => {
    await provide(async (options) => {
      const last = session.apps.at(-1);
      if (!last) throw new Error("No vault is open yet.");
      await last.finish({ keepVault: true });
      return session.open({}, { ...options, existingVault: last.vaultPath });
    });
  },

  step: async ({ obsidian, session }, provide) => {
    await provide((title, body) =>
      test.step(title, async () => {
        const { page } = session.apps.at(-1) ?? obsidian;
        const caption = await page.screencast.showOverlay(
          `<div style="${CAPTION_STYLE}">${escapeHtml(title)}</div>`,
        );
        // On failure the caption stays, so the last frame names the step.
        await body();
        checkErrors(session.apps);
        await caption.dispose();
      }),
    );
  },
});

// Expected failures also swallow unrelated exceptions. Pin the observed symptom
// with ordinary assertions so a new failure or a fix both get our attention.
export const knownBug = (description: string, repaired: boolean): void => {
  if (repaired)
    throw new Error(
      `${description} — this bug seems repaired, take the mark off`,
    );
  test.info().annotations.push({ type: "known bug", description });
};
