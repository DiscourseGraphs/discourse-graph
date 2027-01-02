import getDiscourseNodes, { type DiscourseNode } from "./getDiscourseNodes";
import matchDiscourseNode from "./matchDiscourseNode";
import { getDiscourseNodeTypeCacheVersion } from "./discourseNodeTypeCache";

let discourseNodeTypeCache: Record<string, DiscourseNode | false> = {};
let discourseNodeTypeCacheVersion = -1;

const findDiscourseNode = ({
  uid,
  title,
  nodes,
}: {
  uid: string;
  title?: string;
  nodes?: DiscourseNode[];
}): DiscourseNode | false => {
  const currentCacheVersion = getDiscourseNodeTypeCacheVersion();
  if (discourseNodeTypeCacheVersion !== currentCacheVersion) {
    discourseNodeTypeCache = {};
    discourseNodeTypeCacheVersion = currentCacheVersion;
  }

  if (typeof discourseNodeTypeCache[uid] !== "undefined") {
    return discourseNodeTypeCache[uid];
  }

  const resolvedNodes = nodes ?? getDiscourseNodes();
  const matchingNode =
    resolvedNodes.find((node) =>
      title === undefined
        ? matchDiscourseNode({ ...node, uid })
        : matchDiscourseNode({ ...node, title }),
    ) || false;
  discourseNodeTypeCache[uid] = matchingNode;
  return matchingNode;
};
export default findDiscourseNode;
