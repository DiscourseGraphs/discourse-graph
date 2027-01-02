import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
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

  // Arm the signal before exec. Check the parent in case the runner died before setpriv ran.
  const prefix = [
    "--pdeathsig",
    "TERM",
    "--",
    "sh",
    "-c",
    'test "$PPID" = "$0" && exec "$@"',
    String(process.pid),
  ];
  const probe = spawnSync("setpriv", [...prefix, "true"], {
    env,
    stdio: "ignore",
  });
  if (probe.status !== 0)
    throw new Error(
      "Install util-linux with setpriv --pdeathsig support and put it on PATH.",
    );
  const start = (command: string[], extra?: NodeJS.ProcessEnv): ChildProcess =>
    spawn("setpriv", [...prefix, ...command], {
      env: { ...env, ...extra },
      stdio: "inherit",
      detached: true,
    });

  // Automatic allocation can replace an existing desktop socket on display 0.
  let n = 90;
  const lock = (): string => `/tmp/.X${n}-lock`;
  const socket = (): string => `/tmp/.X11-unix/X${n}`;
  const exists = (file: string): fs.Stats | undefined =>
    fs.lstatSync(file, { throwIfNoEntry: false });
  while (exists(lock()) || exists(socket())) n++;
  env.DISPLAY = `:${n}`;
  const screen = start([
    "Xvfb",
    env.DISPLAY,
    "-screen",
    "0",
    "1920x1080x24",
    "-nolisten",
    "tcp",
  ]);
  let active = screen;
  let stopped = false;
  const stop = (): void => {
    stopped = true;
    process.exitCode = 1;
    active.kill("SIGINT");
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, stop);
  await once(screen, "spawn");
  const lostScreen = (code: number | null): void => {
    console.error(
      code === 127
        ? "Install Xvfb and put it on PATH (Ubuntu: sudo apt install xvfb)."
        : "The private Xvfb display closed. Stopping the tests.",
    );
    stop();
  };
  screen.once("exit", lostScreen);
  let temp: string | undefined;
  try {
    for (let i = 0; i < 100 && !fs.existsSync(socket()) && !stopped; i++)
      await delay(50);
    if (stopped) return;
    if (
      !fs.existsSync(socket()) ||
      Number(fs.readFileSync(lock(), "utf8")) !== screen.pid
    )
      throw new Error("The private Xvfb display failed to start.");
    temp = fs.mkdtempSync("/tmp/dg-");
    env.DG_E2E_TEMP = temp;
    env.DG_E2E_ID = randomUUID();
    env.DG_E2E_RUN = reserveResults(env.DG_E2E_RESULTS, {
      temp,
      runner: process.pid,
      screen: screen.pid,
      display: env.DISPLAY,
      id: env.DG_E2E_ID,
    });
    console.log("Results", env.DG_E2E_RUN);
    console.log("Temporary files", temp);
    active = start([process.execPath, cli, "install", "ffmpeg"], {
      PLAYWRIGHT_SKIP_BROWSER_GC: "1",
    });
    await once(active, "exit");
    if (stopped) return;
    if (active.exitCode !== 0) throw new Error("Failed to install FFmpeg.");
    active = start([
      process.execPath,
      cli,
      "test",
      "--config",
      "e2e-tests/playwright.config.ts",
      ...args,
    ]);
    await once(active, "exit");
    if (!stopped) process.exitCode = active.exitCode ?? 1;
  } finally {
    screen.off("exit", lostScreen);
    screen.kill();
    if (temp) {
      try {
        fs.rmdirSync(temp);
      } catch {
        console.error("Check retained test files in", temp);
      }
    }
  }
};

run().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
