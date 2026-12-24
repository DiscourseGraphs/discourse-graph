import type { CrossAppNodeWithRid } from "../crossAppContracts";
import type { DGSupabaseClient } from "./client";
import {
  getNodeTypeRid,
  getSharedNodeByRid,
  SharedNodeUnreadableError,
  type SharedNodeSpace,
} from "./sharedNodes";

export type NodeProvenance = {
  type: { rid: string; name: string };
  // my_accounts shows an account the reader only sees publicly as "anonymous #id".
  author: string | null;
  sourceUrl?: string;
  sourcePath?: string;
};

export type ReadableNode = {
  node: CrossAppNodeWithRid;
  space: SharedNodeSpace;
  body: string;
  provenance: NodeProvenance;
};

export type ReadableNodeResult =
  | ({ status: "ok" } & ReadableNode)
  | { status: "not_found" }
  | { status: "content_unavailable" };

const rowKey = (spaceId: number, sourceLocalId: string) =>
  `${spaceId}/${sourceLocalId}`;

const filePathOf = (metadata: unknown): string | undefined => {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const { filePath } = metadata as { filePath?: unknown };
  return typeof filePath === "string" ? filePath : undefined;
};

// Keyed by node rid; a node whose type or title row the reader can't see has no entry.
export const getNodesProvenance = async ({
  client,
  nodes,
}: {
  client: DGSupabaseClient;
  nodes: { node: CrossAppNodeWithRid; space: SharedNodeSpace }[];
}): Promise<Map<string, NodeProvenance>> => {
  const provenance = new Map<string, NodeProvenance>();
  if (nodes.length === 0) return provenance;
  const spaceIds = [...new Set(nodes.map(({ space }) => space.id))];
  const [directResponse, typeResponse] = await Promise.all([
    client
      .from("my_contents")
      .select("space_id, source_local_id, metadata, author_of_content(name)")
      .in("space_id", spaceIds)
      .in("source_local_id", [
        ...new Set(nodes.map(({ node }) => node.localId)),
      ])
      .eq("variant", "direct")
      .eq("original", true),
    client
      .from("my_concepts")
      .select("space_id, source_local_id, name")
      .in("space_id", spaceIds)
      .in("source_local_id", [
        ...new Set(nodes.map(({ node }) => node.nodeType)),
      ])
      .eq("is_schema", true),
  ]);
  if (directResponse.error) throw directResponse.error;
  if (typeResponse.error) throw typeResponse.error;
  const directs = new Map(
    directResponse.data.map((row) => [
      rowKey(row.space_id!, row.source_local_id!),
      row,
    ]),
  );
  const typeNames = new Map(
    typeResponse.data.map((row) => [
      rowKey(row.space_id, row.source_local_id!),
      row.name,
    ]),
  );

  for (const { node, space } of nodes) {
    const direct = directs.get(rowKey(space.id, node.localId));
    const typeName = typeNames.get(rowKey(space.id, node.nodeType));
    if (direct === undefined || typeName === undefined) continue;
    provenance.set(node.rid, {
      type: { rid: getNodeTypeRid(node), name: typeName },
      author: direct.author_of_content?.name ?? null,
      ...(space.platform === "Roam"
        ? { sourceUrl: `${space.url}/page/${node.localId}` }
        : { sourcePath: filePathOf(direct.metadata) }),
    });
  }
  return provenance;
};

export const getReadableNodeByRid = async ({
  client,
  rid,
}: {
  client: DGSupabaseClient;
  rid: string;
}): Promise<ReadableNodeResult> => {
  let shared: Awaited<ReturnType<typeof getSharedNodeByRid>>;
  try {
    shared = await getSharedNodeByRid({ client, rid });
  } catch (error) {
    if (error instanceof SharedNodeUnreadableError)
      return { status: "content_unavailable" };
    throw error;
  }
  if (shared === null) return { status: "not_found" };
  const { node, space } = shared;

  const [fullResponse, provenance] = await Promise.all([
    client
      .from("my_contents")
      .select("text")
      .eq("space_id", space.id)
      .eq("source_local_id", node.localId)
      .eq("variant", "full")
      .eq("original", true)
      .maybeSingle(),
    getNodesProvenance({ client, nodes: [shared] }),
  ]);
  if (fullResponse.error) throw fullResponse.error;
  const body = fullResponse.data?.text;
  const nodeProvenance = provenance.get(node.rid);
  if (typeof body !== "string" || nodeProvenance === undefined)
    return { status: "content_unavailable" };
  return { status: "ok", node, space, body, provenance: nodeProvenance };
};
