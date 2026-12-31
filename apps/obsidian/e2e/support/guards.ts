import fs from "node:fs";
import path from "node:path";

export const reserveResults = (requested?: string): string => {
  const root = path.resolve(requested || path.join(__dirname, "../results"));
  fs.mkdirSync(root, { recursive: true });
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
