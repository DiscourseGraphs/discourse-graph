import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { reserveResults, stagePlugin } from "../../e2e/support/guards";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dg-guards-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("claims an empty directory only once and preserves existing files", () => {
  expect(reserveResults(root)).toBe(root);
  const note = path.join(root, "note.md");
  fs.writeFileSync(note, "mine");
  expect(() => reserveResults(root)).toThrow(/empty/);
  expect(fs.readFileSync(note, "utf8")).toBe("mine");
});

it.each(["../other", "discourse-graphs"])(
  "checks the manifest and stages only assets for %s",
  (id) => {
    const target = path.join(root, "copy");
    for (const file of ["manifest.json", "main.js", "styles.css", "data.json"])
      fs.writeFileSync(path.join(root, file), JSON.stringify({ id }));
    if (id === "../other")
      expect(() => stagePlugin(root, target)).toThrow(/manifest/);
    else {
      stagePlugin(root, target);
      expect(fs.readdirSync(target).sort()).toEqual([
        "main.js",
        "manifest.json",
        "styles.css",
      ]);
    }
  },
);
