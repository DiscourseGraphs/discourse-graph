import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsSnapshot } from "~/components/settings/utils/accessors";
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

import discourseConfigRef from "~/utils/discourseConfigRef";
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
    mocks.bulkReadSettings.mockReturnValue({ graphSettingsMigrated: true });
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
    discourseConfigRef.nodes = {
      "legacy-claim": {
        text: "Claim",
        children: [
          {
            text: "Format",
            uid: "format-uid",
            children: [{ text: "[[CLM]] - {content}", uid: "f", children: [] }],
          },
        ],
      },
    };
  });

  it("reads legacy node pages until the graph is migrated", () => {
    mocks.bulkReadSettings.mockReturnValue({ graphSettingsMigrated: false });

    const nodes = getDiscourseNodes();

    expect(getRelationEndpointNodeTypes(nodes)).toEqual(["legacy-claim"]);
    expect(nodes[0]?.format).toBe("[[CLM]] - {content}");
    expect(mocks.getAllDiscourseNodes).not.toHaveBeenCalled();
  });

  it("reads block props once the graph is migrated", () => {
    mocks.bulkReadSettings.mockReturnValue({ graphSettingsMigrated: true });

    expect(getRelationEndpointNodeTypes(getDiscourseNodes())).toEqual([
      "props-claim",
    ]);
  });

  it.each([
    [true, "props-claim"],
    [false, "legacy-claim"],
  ])(
    "takes the migration state from a passed snapshot (%s)",
    (graphSettingsMigrated, expectedType) => {
      const snapshot = { graphSettingsMigrated } as SettingsSnapshot;

      expect(getRelationEndpointNodeTypes(getDiscourseNodes(snapshot))).toEqual(
        [expectedType],
      );
      expect(mocks.bulkReadSettings).not.toHaveBeenCalled();
    },
  );
});
