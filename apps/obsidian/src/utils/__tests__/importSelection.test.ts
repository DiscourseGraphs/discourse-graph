import { describe, it, expect } from "vitest";
import type { GroupWithNodes, ImportableNode } from "~/types";
import {
  getImportableNodeKey,
  getSelectedNodes,
  toggleSelectedNodeKey,
} from "~/utils/importSelection";

const buildNode = ({
  spaceId,
  nodeInstanceId,
}: {
  spaceId: number;
  nodeInstanceId: string;
}): ImportableNode => ({
  nodeInstanceId,
  title: nodeInstanceId,
  spaceId,
  spaceName: `Space ${spaceId}`,
  groupId: String(spaceId),
});

const loadGroups = (): GroupWithNodes[] =>
  [1, 2].map((spaceId) => ({
    groupId: String(spaceId),
    nodes: ["claim", "evidence"].map((nodeInstanceId) =>
      buildNode({ spaceId, nodeInstanceId }),
    ),
    authorIds: new Set<string>(),
    spacePlatform: "Obsidian",
  }));

describe("getImportableNodeKey", () => {
  it("tells apart nodes that share an instance id across spaces", () => {
    expect(
      getImportableNodeKey(buildNode({ spaceId: 1, nodeInstanceId: "claim" })),
    ).not.toBe(
      getImportableNodeKey(buildNode({ spaceId: 2, nodeInstanceId: "claim" })),
    );
  });
});

describe("toggleSelectedNodeKey", () => {
  it("adds an unselected key and removes a selected one", () => {
    const selected = toggleSelectedNodeKey({
      selectedNodeKeys: new Set(),
      key: "1:claim",
    });
    expect([...selected]).toEqual(["1:claim"]);
    expect([
      ...toggleSelectedNodeKey({ selectedNodeKeys: selected, key: "1:claim" }),
    ]).toEqual([]);
  });

  it("leaves the previous selection untouched", () => {
    const previous = new Set(["1:claim"]);
    toggleSelectedNodeKey({ selectedNodeKeys: previous, key: "1:claim" });
    expect([...previous]).toEqual(["1:claim"]);
  });
});

describe("getSelectedNodes", () => {
  it("returns only the selected nodes", () => {
    const selectedNodeKeys = new Set([
      getImportableNodeKey({ spaceId: 2, nodeInstanceId: "claim" }),
    ]);

    expect(
      getSelectedNodes({ groupsWithNodes: loadGroups(), selectedNodeKeys }),
    ).toEqual([buildNode({ spaceId: 2, nodeInstanceId: "claim" })]);
  });

  it("keeps the selection when the list is loaded again in another order", () => {
    const selectedNodeKeys = new Set([
      getImportableNodeKey({ spaceId: 1, nodeInstanceId: "evidence" }),
    ]);
    const reloadedGroups = loadGroups().map((group) => ({
      ...group,
      nodes: [...group.nodes].reverse(),
    }));

    expect(
      getSelectedNodes({ groupsWithNodes: reloadedGroups, selectedNodeKeys }),
    ).toEqual([buildNode({ spaceId: 1, nodeInstanceId: "evidence" })]);
  });

  it("returns nothing for an empty selection", () => {
    expect(
      getSelectedNodes({
        groupsWithNodes: loadGroups(),
        selectedNodeKeys: new Set(),
      }),
    ).toEqual([]);
  });
});
