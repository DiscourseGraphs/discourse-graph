import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  expectNodeOnDisk,
  readRelations,
  nodeFields,
  readCanvasDocument,
} from "../../e2e-tests/support/actions";
import type { ObsidianApp } from "../../e2e-tests/support/obsidianApp";
import {
  CLAIM,
  PLUGIN_DATA_PATH,
  RELATED_VAULT,
} from "../../e2e-tests/support/graph";

let app: ObsidianApp;
const write = (name: string, text: string): void =>
  fs.writeFileSync(path.join(app.vaultPath, name), text);
beforeEach(() => {
  app = {
    vaultPath: fs.mkdtempSync(path.join(os.tmpdir(), "dg-saved-")),
  } as ObsidianApp;
  for (const [name, text] of Object.entries(RELATED_VAULT))
    if (!name.includes("/")) write(name, text);
});
afterEach(() => fs.rmSync(app.vaultPath, { recursive: true, force: true }));

it("rejects a missing note even if its type has no ID", async () => {
  fs.mkdirSync(path.dirname(path.join(app.vaultPath, PLUGIN_DATA_PATH)), {
    recursive: true,
  });
  write(PLUGIN_DATA_PATH, JSON.stringify({ nodeTypes: [{ name: "Claim" }] }));
  await expect(
    expectNodeOnDisk(app, { file: "missing.md", type: "Claim" }),
  ).rejects.toThrow("Missing ID");
});

it("resolves unique instance IDs and verifies the relation key", () => {
  const json = RELATED_VAULT["relations.json"]!;
  expect(readRelations(app)[0]?.destination).toBe(CLAIM);
  write("relations.json", json.replace("inst_claim", CLAIM));
  expect(() => readRelations(app)).toThrow("Unknown relation endpoint");
  write("relations.json", json.replace("relation_1", "other"));
  expect(() => readRelations(app)).toThrow("Mismatched relation ID");
  write("relations.json", json);
  write("duplicate.md", RELATED_VAULT[CLAIM + ".md"]!);
  expect(() => readRelations(app)).toThrow("duplicate nodeInstanceId");
});
it("reads only the exact YAML field at the start", () => {
  expect(nodeFields('---\nnodeTypeId: "node_clm"\n---\n').nodeTypeId).toBe(
    "node_clm",
  );
  expect(nodeFields("---\nnodeTypeId: node_clm_more\n---").nodeTypeId).not.toBe(
    "node_clm",
  );
  expect(
    nodeFields("Body\n---\nnodeTypeId: node_clm\n---").nodeTypeId,
  ).toBeUndefined();
});
it("rejects broken canvas delimiters and partial writes", () => {
  const start = "!!!_START_OF_TLDRAW_DG_DATA__DO_NOT_CHANGE_THIS_PHRASE_!!!";
  const end = start.replace("_START_", "_END_");
  const full = start + '\n{"raw":{"records":[]}}\n' + end;
  const writeCanvas = (text: string): void => write("Canvas-1.md", text);
  for (const bad of [
    full.replace("START_OF", "START"),
    full.replace("END_OF", "END"),
    full.replace("}}", "}"),
  ]) {
    writeCanvas(bad);
    expect(() => readCanvasDocument(app)).toThrow();
  }
  writeCanvas(full);
  expect(readCanvasDocument(app).data.raw.records).toEqual([]);
});
