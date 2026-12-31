import fs from "node:fs";
import path from "node:path";

const allowed = [
  "PATH",
  "HOME",
  "LANG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "DG_PLUGIN_DIR",
  "DG_PLUGIN_VERSION",
  "DG_LAST_RELEASE",
  "DG_E2E_RESULTS",
  "OBSIDIAN_CACHE",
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

export const reserveResults = (requested?: string): string => {
  const folder = path.resolve(requested || path.join(__dirname, "../results"));
  fs.mkdirSync(folder, { recursive: true });
  const root = fs.realpathSync(folder);
  if (!requested) return fs.mkdtempSync(path.join(root, "run-"));
  if (fs.readdirSync(root).length)
    throw new Error("DG_E2E_RESULTS must name a new or empty directory.");
  // Only one runner may claim an empty directory.
  fs.writeFileSync(path.join(root, ".run"), "", { flag: "wx" });
  return root;
};

export const stagePlugin = (source: string, target: string): void => {
  fs.mkdirSync(target);
  for (const name of ["manifest.json", "main.js", "styles.css"])
    fs.copyFileSync(path.join(source, name), path.join(target, name));
  // The launcher uses this ID as the destination directory inside the vault.
  const manifest = JSON.parse(
    fs.readFileSync(path.join(target, "manifest.json"), "utf8"),
  ) as { id: string };
  if (manifest.id !== "discourse-graphs")
    throw new Error("The build must have manifest id discourse-graphs.");
};
