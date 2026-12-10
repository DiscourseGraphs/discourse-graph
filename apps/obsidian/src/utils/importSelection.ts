import type { GroupWithNodes, ImportableNode } from "~/types";

export const getImportableNodeKey = ({
  spaceId,
  nodeInstanceId,
}: Pick<ImportableNode, "spaceId" | "nodeInstanceId">): string =>
  `${spaceId}:${nodeInstanceId}`;

export const toggleSelectedNodeKey = ({
  selectedNodeKeys,
  key,
}: {
  selectedNodeKeys: Set<string>;
  key: string;
}): Set<string> => {
  const next = new Set(selectedNodeKeys);
  if (!next.delete(key)) next.add(key);
  return next;
};

export const getSelectedNodes = ({
  groupsWithNodes,
  selectedNodeKeys,
}: {
  groupsWithNodes: GroupWithNodes[];
  selectedNodeKeys: Set<string>;
}): ImportableNode[] =>
  groupsWithNodes.flatMap((group) =>
    group.nodes.filter((node) =>
      selectedNodeKeys.has(getImportableNodeKey(node)),
    ),
  );
