import { isSupportedContentType } from "@repo/content-model/constants";
import { resolveSchemaFormat } from "@repo/utils/resolveSchemaFormat";
import type { CrossAppNodeWithRid } from "../crossAppContracts";
import type { DGSupabaseClient } from "./client";
import { dbNodeToCrossApp } from "./dbToCrossAppConverters";
import { ridToSpaceUriAndLocalId } from "./rid";
import { getNodeTypeRid, type SharedNodeSpace } from "./sharedNodes";

export type NodeProvenance = {
  type: { rid: string; name: string };
  // my_accounts shows an account the reader only sees publicly as "anonymous #id".
  author: { name: string | null };
  space: Pick<SharedNodeSpace, "name" | "platform" | "url">;
  sourceUrl?: string;
  sourcePath?: string;
};

export type ReadableNode = CrossAppNodeWithRid & NodeProvenance;

export type ReadableNodeResult =
  | { status: "ok"; node: ReadableNode }
  | { status: "not_found" }
  | { status: "content_unavailable" };

const getFilePath = (metadata: unknown): string | undefined => {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const { filePath } = metadata as { filePath?: unknown };
  return typeof filePath === "string" ? filePath : undefined;
};

export const getNodeProvenance = ({
  node,
  space,
  typeName,
  authorName,
  directMetadata,
}: {
  node: CrossAppNodeWithRid;
  space: NodeProvenance["space"];
  typeName: string;
  authorName: string | null;
  directMetadata: unknown;
}): NodeProvenance => ({
  type: { rid: getNodeTypeRid(node), name: typeName },
  author: { name: authorName },
  space: { name: space.name, platform: space.platform, url: space.url },
  ...(space.platform === "Roam"
    ? { sourceUrl: `${space.url}/page/${node.localId}` }
    : { sourcePath: getFilePath(directMetadata) }),
});

export const getReadableNodeByRid = async ({
  client,
  rid,
}: {
  client: DGSupabaseClient;
  rid: string;
}): Promise<ReadableNodeResult> => {
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(rid);
  // Like the shared node reads, selects only core_title from literal_content, so the node
  // carries no sourceData.
  const [conceptResponse, contentsResponse] = await Promise.all([
    client
      .from("my_concepts")
      .select(
        "core_title:literal_content->>core_title, is_schema, last_modified, reference_content, schema_id, source_local_id, space_id, concepts_of_relation(id, space_id, source_local_id, my_spaces(url)), schema_of_concept(source_local_id, name, format:literal_content->>format, sourceDataFormat:literal_content->source_data->>format), my_spaces!inner(id, name, platform, url)",
      )
      .eq("my_spaces.url", spaceUri)
      .eq("source_local_id", sourceLocalId)
      .eq("is_schema", false)
      .eq("is_relation", false)
      .maybeSingle(),
    client
      .from("my_contents")
      .select(
        "author_id, content_type, created, last_modified, metadata, source_local_id, space_id, text, variant, author_of_content(account_local_id, name), my_spaces!inner(url)",
      )
      .eq("my_spaces.url", spaceUri)
      .eq("source_local_id", sourceLocalId)
      .eq("original", true)
      .in("variant", ["direct", "full"]),
  ]);
  if (conceptResponse.error) throw conceptResponse.error;
  if (contentsResponse.error) throw contentsResponse.error;
  if (conceptResponse.data === null) return { status: "not_found" };

  const {
    core_title: coreTitle,
    schema_of_concept: type,
    my_spaces: space,
    ...concept
  } = conceptResponse.data;
  const direct = contentsResponse.data.find((c) => c.variant === "direct");
  const full = contentsResponse.data.find((c) => c.variant === "full");
  const author = direct?.author_of_content;
  if (!type?.source_local_id || !direct || !author)
    return { status: "content_unavailable" };

  const spaceMap: Record<number, string> = { [space.id]: space.url };
  concept.concepts_of_relation.forEach((slot) => {
    if (slot.my_spaces) spaceMap[slot.space_id] = slot.my_spaces.url;
  });
  let node: CrossAppNodeWithRid;
  try {
    node = dbNodeToCrossApp({
      row: {
        concept: { ...concept, literal_content: { core_title: coreTitle } },
        direct,
        fullLastModified: full?.last_modified ?? null,
      },
      spaceMap,
      accountMap: { [direct.author_id!]: author.account_local_id },
      schemaMap: { [concept.schema_id!]: type.source_local_id },
      formatMap: { [concept.schema_id!]: resolveSchemaFormat(type) },
      slotTargetMap: {},
    });
    if (full) {
      if (
        typeof full.text !== "string" ||
        !isSupportedContentType(full.content_type)
      )
        throw new Error(`Unsupported full content type: ${full.content_type}`);
      node.content.full = {
        value: full.text,
        contentType: full.content_type,
      };
    }
  } catch (error) {
    console.warn(`Could not convert node ${rid}:`, error);
    return { status: "content_unavailable" };
  }
  return {
    status: "ok",
    node: {
      ...node,
      ...getNodeProvenance({
        node,
        space,
        typeName: type.name,
        authorName: author.name,
        directMetadata: direct.metadata,
      }),
    },
  };
};
