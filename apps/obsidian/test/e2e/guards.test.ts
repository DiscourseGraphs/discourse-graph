import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as guards from "../../e2e-tests/support/guards";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dg-guards-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const run = {
  temp: "/tmp/dg-stale",
  runner: 1,
  screen: 2,
  display: ":90",
  id: "stale",
};

it("claims an empty directory once even through a link", () => {
  const dir = path.join(root, "real");
  const link = path.join(root, "link");
  fs.mkdirSync(dir);
  fs.symlinkSync(dir, link, "junction");
  expect(guards.reserveResults(link, run)).toBe(fs.realpathSync(dir));
  expect(() => guards.reserveResults(dir, run)).toThrow(/empty/);
});

it("preserves pre-existing files", () => {
  const note = path.join(root, "note.md");
  fs.writeFileSync(note, "mine");
  expect(() => guards.reserveResults(root, run)).toThrow(/empty/);
  expect(fs.readFileSync(note, "utf8")).toBe("mine");
});

it("rejects a linked path into the published package", () => {
  const link = path.join(root, "link");
  fs.symlinkSync(path.resolve(__dirname, "../../src"), link, "junction");
  expect(() => guards.reserveResults(link, run)).toThrow(/outside the package/);
});

it.each(["datacore", "discourse-graphs"])(
  "checks a downloaded %s and excludes cached settings",
  (id) => {
    const asset = (name: string) => path.join(root, name);
    fs.writeFileSync(asset("data.json"), "stale");
    fs.writeFileSync(asset("main.js"), "");
    fs.writeFileSync(asset("manifest.json"), JSON.stringify({ id: "wrong" }));
    const options = { source: root, id, downloaded: true };
    expect(() =>
      guards.stagePlugin({ ...options, target: asset("bad") }),
    ).toThrow("manifest id " + id);
    fs.writeFileSync(
      asset("manifest.json"),
      JSON.stringify({ id, version: "1.0" }),
    );
    guards.stagePlugin({ ...options, target: asset("ok") });
    expect(fs.readdirSync(asset("ok")).sort()).toEqual([
      "main.js",
      "manifest.json",
    ]);
  },
);

it.each(["../other", "discourse-graphs"])(
  "checks the manifest and stages only assets for %s",
  (id) => {
    const target = path.join(root, "copy");
    for (const file of ["manifest.json", "main.js", "styles.css", "data.json"])
      fs.writeFileSync(
        path.join(root, file),
        JSON.stringify({ id, version: "1" }),
      );
    if (id === "../other")
      expect(() => guards.stagePlugin({ source: root, target })).toThrow(
        /manifest/,
      );
    else {
      guards.stagePlugin({ source: root, target });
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
