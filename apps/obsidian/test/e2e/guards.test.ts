import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as guards from "../../e2e/support/guards";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dg-guards-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("claims an empty directory only once and preserves existing files", () => {
  const dir = path.join(root, "real");
  const link = path.join(root, "link");
  fs.mkdirSync(dir);
  fs.symlinkSync(dir, link);
  expect(guards.reserveResults(link)).toBe(dir);
  const note = path.join(dir, "note.md");
  fs.writeFileSync(note, "mine");
  expect(() => guards.reserveResults(dir)).toThrow(/empty/);
  expect(fs.readFileSync(note, "utf8")).toBe("mine");
});

it.each(["../other", "discourse-graphs"])(
  "checks the manifest and stages only assets for %s",
  (id) => {
    const target = path.join(root, "copy");
    for (const file of ["manifest.json", "main.js", "styles.css", "data.json"])
      fs.writeFileSync(path.join(root, file), JSON.stringify({ id }));
    if (id === "../other")
      expect(() => guards.stagePlugin(root, target)).toThrow(/manifest/);
    else {
      guards.stagePlugin(root, target);
      expect(fs.readdirSync(target).sort()).toEqual([
        "main.js",
        "manifest.json",
        "styles.css",
      ]);
    }
  },
);

it("passes only test arguments and named variables", () => {
  const args = ["canvas", "--project=obsidian-latest", "-g", "claim", "--list"];
  const desktop = { PATH: "bin", DISPLAY: ":0", WAYLAND_DISPLAY: "desktop" };
  const { env, args: passed } = guards.runnerOptions(args, desktop);
  expect(passed).toEqual(args);
  expect(env).toEqual({ PATH: "bin", TMPDIR: "/tmp" });
  for (const flag of [
    "-cFILE",
    "--output",
    "--reporter=blob",
    "--last-failed-file",
  ])
    expect(() => guards.runnerOptions([flag], {})).toThrow(/file filters/);
  for (const name of ["PW_TEST_REPORTER", "PLAYWRIGHT_JSON_OUTPUT_FILE"])
    expect(() => guards.runnerOptions([], { [name]: "file" })).toThrow(name);
});
