import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscourseNode } from "~/utils/getDiscourseNodes";

vi.hoisted(() => {
  (globalThis as { window: unknown }).window = {
    roamAlphaAPI: {
      util: {
        generateUID: () => "generated-uid",
      },
    },
  };
});

const mocks = vi.hoisted(() => ({
  bulkReadSettings: vi.fn(),
  getAllDiscourseNodes: vi.fn(),
}));

vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: mocks.bulkReadSettings,
  getAllDiscourseNodes: mocks.getAllDiscourseNodes,
}));

import getDiscourseNodes, {
  getRelationEndpointNodeTypes,
} from "~/utils/getDiscourseNodes";

const makeUserNode = ({
  text,
  type,
}: {
  text: string;
  type: string;
}): DiscourseNode => ({
  text,
  type,
  shortcut: "",
  specification: [],
  backedBy: "user",
  canvasSettings: {},
  format: "{content}",
});

describe("getRelationEndpointNodeTypes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("excludes default Page and Block nodes while keeping user-configured types", () => {
    mocks.getAllDiscourseNodes.mockReturnValue([
      makeUserNode({ text: "Claim", type: "CLM" }),
      makeUserNode({ text: "Evidence", type: "EVD" }),
    ]);

    const discourseNodes = getDiscourseNodes();
    expect(discourseNodes.map((n) => n.type)).toEqual(
      expect.arrayContaining(["page-node", "blck-node"]),
    );

    expect(getRelationEndpointNodeTypes(discourseNodes)).toEqual([
      "CLM",
      "EVD",
    ]);
  });

  it("keeps a user-configured node that shares a default node's name", () => {
    mocks.getAllDiscourseNodes.mockReturnValue([
      makeUserNode({ text: "Page", type: "user-page-node" }),
    ]);

    expect(getRelationEndpointNodeTypes(getDiscourseNodes())).toEqual([
      "user-page-node",
    ]);
  });
});

describe("getDiscourseNodes store selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAllDiscourseNodes.mockReturnValue([
      makeUserNode({ text: "Claim", type: "props-claim" }),
    ]);
  });

  it("reads node types from block props without checking the migration marker", () => {
    expect(getRelationEndpointNodeTypes(getDiscourseNodes())).toEqual([
      "props-claim",
    ]);
    expect(mocks.bulkReadSettings).not.toHaveBeenCalled();
  });
});
