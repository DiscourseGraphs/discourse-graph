import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runnerOptions, reserveResults } from "./support/guards";

const run = async (): Promise<void> => {
  if (process.platform !== "linux")
    throw new Error("Obsidian desktop tests require Linux with Xvfb.");
  const { env, args } = runnerOptions(process.argv.slice(2), process.env);
  const cli = path.join(
    path.dirname(require.resolve("playwright/package.json")),
    "cli.js",
  );

  // Automatic allocation can replace an existing desktop socket on display 0.
  let n = 90;
  const lock = () => `/tmp/.X${n}-lock`;
  const socket = () => `/tmp/.X11-unix/X${n}`;
  const exists = (file: string) =>
    fs.lstatSync(file, { throwIfNoEntry: false });
  while (exists(lock()) || exists(socket())) n++;
  env.DISPLAY = `:${n}`;
  const options = { env, stdio: "inherit", detached: true } as const;
  const screen = spawn(
    "Xvfb",
    [env.DISPLAY, "-screen", "0", "1920x1080x24", "-nolisten", "tcp"],
    options,
  );
  let active = screen;
  process.on("SIGINT", () => active.kill("SIGINT"));
  process.on("SIGTERM", () => active.kill("SIGTERM"));
  await once(screen, "spawn").catch(() => {
    throw new Error(
      "Install Xvfb and put it on PATH (Ubuntu: sudo apt install xvfb).",
    );
  });
  try {
    for (let i = 0; i < 100 && !fs.existsSync(socket()); i++) await delay(50);
    if (
      !fs.existsSync(socket()) ||
      Number(fs.readFileSync(lock(), "utf8")) !== screen.pid
    )
      throw new Error("The private Xvfb display failed to start.");
    env.DG_E2E_RUN = reserveResults(env.DG_E2E_RESULTS);
    console.log("Results", env.DG_E2E_RUN);
    execFileSync(process.execPath, [cli, "install", "ffmpeg"], {
      env,
      stdio: "inherit",
    });
    active = spawn(
      process.execPath,
      [cli, "test", "--config", "e2e/playwright.config.ts", ...args],
      options,
    );
    await once(active, "exit");
    process.exitCode = active.exitCode ?? 1;
  } finally {
    screen.kill();
  }
};

run().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
