import { env as runtime } from "node:process";
import fs from "node:fs";
import path from "node:path";

// The runner creates display and run metadata after Turbo filters the environment. Caller inputs belong here and in turbo.json.
const allowed = [
  "PATH",
  "HOME",
  "LANG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "DG_PLUGIN_DIR",
  "DG_PLUGIN_VERSION",
  "DG_LAST_RELEASE",
  "DG_E2E_RESULTS",
  "OBSIDIAN_VERSIONS",
  "E2E_WORKERS",
  "E2E_TRACES",
];

export const runnerOptions = (input: string[], source: NodeJS.ProcessEnv) => {
  const env: NodeJS.ProcessEnv = { TMPDIR: "/tmp" };
  for (const name of Object.keys(source)) {
    if (allowed.includes(name)) env[name] = source[name];
    else if (/^(PW_|PLAYWRIGHT_)/.test(name))
      throw new Error(`Unset ${name} before running the desktop tests.`);
  }
  const args: string[] = [];
  const flags = /^(--(project|grep)(=.+)?|-g|--list)$/;
  for (let i = 0; i < input.length; i++) {
    const arg = input[i]!;
    const folder = input[i + 1];
    if (!arg.startsWith("-") || flags.test(arg)) args.push(arg);
    else if (arg === "--evergreen")
      args.push("--grep-invert=@follows-the-design");
    else if (arg === "--build" && folder && !folder.startsWith("-")) {
      env.DG_PLUGIN_DIR = path.resolve(
        source.INIT_CWD ?? process.cwd(),
        folder,
      );
      i++;
    } else
      throw new Error(
        "Use file filters, --project, -g/--grep, --list, --evergreen or --build <folder> only.",
      );
  }
  if (env.DG_PLUGIN_VERSION && env.DG_PLUGIN_DIR)
    throw new Error(
      "Choose either DG_PLUGIN_VERSION or a build folder (--build or DG_PLUGIN_DIR).",
    );
  return { env, args };
};

type Run = {
  temp: string;
  id: string;
  display: string;
  screen: number;
  runner: number;
};

export const reserveResults = (
  requested: string | undefined,
  run: Run,
): string => {
  const folder = path.resolve(requested || path.join(__dirname, "../results"));
  fs.mkdirSync(folder, { recursive: true });
  const parent = fs.realpathSync(folder);
  const pkg = fs.realpathSync(path.resolve(__dirname, "../.."));
  const relative = path.relative(pkg, parent);
  if (
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative) &&
    !relative.startsWith("e2e-tests" + path.sep)
  )
    throw new Error("Keep results outside the package or under e2e-tests/.");
  const root = requested ? parent : fs.mkdtempSync(path.join(parent, "run-"));
  if (fs.readdirSync(root).length)
    throw new Error("DG_E2E_RESULTS must name a new or empty directory.");
  fs.writeFileSync(path.join(root, ".run"), JSON.stringify({ ...run, root }), {
    flag: "wx",
  });
  return root;
};

// The config runs in the CLI and its workers, before Playwright clears output.
export const activeRun = (): Run & { root: string } => {
  const { DG_E2E_RUN: root, DG_E2E_ID: id, DISPLAY } = runtime;
  try {
    if (process.platform === "linux" && root && id && DISPLAY) {
      const record = JSON.parse(
        fs.readFileSync(path.join(root, ".run"), "utf8"),
      ) as Run & { root: string };
      const { runner, screen } = record;
      const n = Number(DISPLAY.slice(1));
      const parentOf = (pid: number): number =>
        Number(
          /^PPid:\s+(\d+)/m.exec(
            fs.readFileSync(`/proc/${pid}/status`, "utf8"),
          )?.[1],
        );
      if (
        record.id === id &&
        record.root === root &&
        record.temp === runtime.DG_E2E_TEMP &&
        /^\/tmp\/dg-[a-zA-Z0-9]{6}$/.test(record.temp) &&
        fs.realpathSync(record.temp) === record.temp &&
        fs.realpathSync(root) === root &&
        record.display === DISPLAY &&
        DISPLAY === `:${n}` &&
        n >= 90 &&
        (process.ppid === runner || parentOf(process.ppid) === runner) &&
        parentOf(screen) === runner &&
        fs.readFileSync(`/proc/${screen}/comm`, "utf8").trim() === "Xvfb" &&
        fs.statSync(`/tmp/.X11-unix/X${n}`).isSocket() &&
        Number(fs.readFileSync(`/tmp/.X${n}-lock`, "utf8")) === screen
      )
        return record;
    }
  } catch {
    // Incomplete record, dead runner or missing display.
  }
  throw new Error(
    "No active private display. Use pnpm --filter @discourse-graphs/obsidian test:e2e to run these tests.",
  );
};

export const stagePlugin = ({
  source,
  target,
  id = "discourse-graphs",
  downloaded = false,
}: {
  source: string;
  target: string;
  id?: string;
  downloaded?: boolean;
}): string => {
  fs.mkdirSync(target);
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    const asset = path.join(source, name);
    if (downloaded && name === "styles.css" && !fs.existsSync(asset)) continue;
    fs.copyFileSync(asset, path.join(target, name));
  }
  const manifest = JSON.parse(
    fs.readFileSync(path.join(target, "manifest.json"), "utf8"),
  ) as { id: string; version: string };
  if (manifest.id !== id)
    throw new Error(`The build must have manifest id ${id}.`);
  if (typeof manifest.version !== "string" || !manifest.version.trim())
    throw new Error("The build must have a manifest version.");
  return manifest.version;
};
