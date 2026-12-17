import { TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import { nodeInstanceToCrossApp } from "~/utils/obsidianToCrossAppConverters";

const nodeWithFrontmatter = (
  otherFrontmatter: Record<string, unknown>,
): ReturnType<typeof nodeInstanceToCrossApp> =>
  nodeInstanceToCrossApp({
    nodeData: {
      file: Object.assign(new TFile(), {
        basename: "CLM - sleep",
        path: "CLM - sleep.md",
      }),
      frontmatter: {
        nodeInstanceId: "node-1",
        nodeTypeId: "type-1",
        ...otherFrontmatter,
      },
      nodeTypeId: "type-1",
      nodeInstanceId: "node-1",
      created: "2026-10-01T00:00:00.000Z",
      last_modified: "2026-10-02T00:00:00.000Z",
      changeTypes: [],
    },
    format: "CLM - {content}",
    accountLocalId: "account-1",
  });

describe("nodeInstanceToCrossApp sourceData", () => {
  it("carries a note's frontmatter without the node ids", () => {
    expect(
      nodeWithFrontmatter({ tags: ["sleep"], aliases: null }).sourceData,
    ).toStrictEqual({ tags: ["sleep"], aliases: null });
  });

  it("carries an empty object for a note with no other frontmatter", () => {
    expect(nodeWithFrontmatter({}).sourceData).toStrictEqual({});
  });
});
