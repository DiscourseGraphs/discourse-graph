import type {
  CrossAppNodeSchemaWithRid,
  CrossAppNodeWithRid,
} from "../crossAppContracts";
import type { DGSupabaseClient } from "./client";
import { ridToSpaceUriAndLocalId, spaceUriAndLocalIdToRid } from "./rid";
import {
  dbNodeSchemaToCrossApp,
  dbNodesToCrossApp,
  getAccountMap,
  getConceptMap,
  getSpaceMap,
  type DbNodeConcept,
  type DbNodeRows,
} from "./dbToCrossAppConverters";
import { getAllPages } from "./pagination";
import type { Tables } from "../dbTypes";

export type SharedNodeSpace = Pick<
  Tables<"my_spaces">,
  "id" | "name" | "platform" | "url"
>;

export type SharedNodeListing = {
  nodes: CrossAppNodeWithRid[];
  spaces: Record<string, SharedNodeSpace>;
};

type SharedNodeConcept = Omit<Required<DbNodeConcept>, "literal_content"> & {
  core_title: string | null;
};

export type SharedNodeRows = Omit<DbNodeRows, "nodes"> & {
  nodes: SharedNodeConcept[];
  spaces: SharedNodeSpace[];
};

const CONCEPT_COLUMNS_WITH_SLOTS =
  "core_title:literal_content->>core_title, is_schema, last_modified, schema_id, source_local_id, space_id, reference_content, concepts_of_relation(id, space_id, source_local_id)";
const DIRECT_CONTENT_COLUMNS =
  "author_id, created, last_modified, source_local_id, space_id, text, variant";
const FULL_CONTENT_SUMMARY_COLUMNS = "last_modified, source_local_id, space_id";
const SPACE_COLUMNS = "id, name, platform, url";

const getAssociatedSpaces = async ({
  client,
  concepts,
  currentSpace,
  currentSpaceId,
}: {
  client: DGSupabaseClient;
  concepts: SharedNodeConcept[];
  currentSpace?: SharedNodeSpace;
  currentSpaceId?: number;
}): Promise<SharedNodeSpace[]> => {
  const associatedSpaceIds = new Set([
    ...concepts.map((cpt) => cpt.space_id),
    ...concepts.flatMap((cpt) =>
      cpt.concepts_of_relation.map((cr) => cr.space_id),
    ),
  ]);
  if (currentSpace !== undefined) {
    currentSpaceId = currentSpace.id ?? currentSpaceId;
  } else if (currentSpaceId !== undefined)
    associatedSpaceIds.add(currentSpaceId);
  const spaces: SharedNodeSpace[] = [];
  if (currentSpace !== undefined && currentSpaceId !== undefined) {
    spaces.push(currentSpace);
    associatedSpaceIds.delete(currentSpaceId);
  }
  if (associatedSpaceIds.size > 0) {
    const { data, error } = await client
      .from("my_spaces")
      .select(SPACE_COLUMNS)
      .in("id", [...associatedSpaceIds]);
    if (error) throw error;
    spaces.push(...data);
  }
  return spaces;
};

const getSharedNodeRows = async ({
  client,
  currentSpaceId,
}: {
  client: DGSupabaseClient;
  currentSpaceId: number;
}): Promise<SharedNodeRows> => {
  const [conceptsResponse, directResponse, fullResponse] = await Promise.all([
    client
      .from("my_concepts")
      .select(CONCEPT_COLUMNS_WITH_SLOTS)
      .neq("space_id", currentSpaceId)
      .eq("is_schema", false)
      .eq("is_relation", false),
    client
      .from("my_contents")
      .select(DIRECT_CONTENT_COLUMNS)
      .neq("space_id", currentSpaceId)
      .eq("variant", "direct"),
    client
      .from("my_contents")
      .select(FULL_CONTENT_SUMMARY_COLUMNS)
      .neq("space_id", currentSpaceId)
      .eq("variant", "full"),
  ]);
  if (conceptsResponse.error) throw conceptsResponse.error;
  if (directResponse.error) throw directResponse.error;
  if (fullResponse.error) throw fullResponse.error;
  const spaces = await getAssociatedSpaces({
    client,
    concepts: conceptsResponse.data,
    currentSpaceId,
  });

  return {
    nodes: conceptsResponse.data,
    directContents: directResponse.data,
    fullContentSummaries: fullResponse.data,
    spaces,
  };
};

const toSharedNodeListing = async ({
  client,
  spaces,
  nodes: concepts,
  ...rows
}: SharedNodeRows & {
  client: DGSupabaseClient;
}): Promise<SharedNodeListing> => {
  const nodes = await dbNodesToCrossApp({
    client,
    ...rows,
    nodes: concepts.map(({ core_title: coreTitle, ...concept }) => ({
      ...concept,
      // CONCEPT_COLUMNS_WITH_SLOTS selects only core_title from literal_content,
      // so these nodes carry no sourceData. A literal_content field that a
      // reader of these nodes needs has to be added there and here.
      literal_content: { core_title: coreTitle },
    })),
    spaceMap: Object.fromEntries(spaces.map(({ id, url }) => [id, url])),
  });
  return {
    nodes: nodes.sort(
      (left, right) =>
        right.modifiedAt.getTime() - left.modifiedAt.getTime() ||
        left.content.direct.value.localeCompare(right.content.direct.value),
    ),
    spaces: Object.fromEntries(spaces.map((space) => [space.url, space])),
  };
};

export const listGroupSharedNodes = async ({
  client,
  currentSpaceId,
}: {
  client: DGSupabaseClient;
  currentSpaceId: number;
}): Promise<SharedNodeListing> => {
  const rows = await getSharedNodeRows({ client, currentSpaceId });
  return toSharedNodeListing({ client, ...rows });
};

export const getSharedNodeSpace = ({
  node,
  spaces,
}: {
  node: CrossAppNodeWithRid;
  spaces: SharedNodeListing["spaces"];
}): SharedNodeSpace => {
  const space = spaces[ridToSpaceUriAndLocalId(node.rid).spaceUri];
  if (space === undefined) throw new Error(`Missing the space of ${node.rid}`);
  return space;
};

export const getNodeTypeRid = (node: CrossAppNodeWithRid): string =>
  spaceUriAndLocalIdToRid(
    ridToSpaceUriAndLocalId(node.rid).spaceUri,
    node.nodeType,
    "schema",
  );

export const getSharedNodeByRid = async ({
  client,
  rid,
}: {
  client: DGSupabaseClient;
  rid: string;
}): Promise<{ node: CrossAppNodeWithRid; space: SharedNodeSpace } | null> => {
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(rid);
  const spaceResponse = await client
    .from("my_spaces")
    .select(SPACE_COLUMNS)
    .eq("url", spaceUri)
    .maybeSingle();
  if (spaceResponse.error) throw spaceResponse.error;
  const space = spaceResponse.data;
  if (!space) return null;

  const [conceptsResponse, directResponse, fullResponse] = await Promise.all([
    client
      .from("my_concepts")
      .select(CONCEPT_COLUMNS_WITH_SLOTS)
      .eq("space_id", space.id)
      .eq("source_local_id", sourceLocalId)
      .eq("is_schema", false)
      .eq("is_relation", false),
    client
      .from("my_contents")
      .select(DIRECT_CONTENT_COLUMNS)
      .eq("space_id", space.id)
      .eq("source_local_id", sourceLocalId)
      .eq("variant", "direct"),
    client
      .from("my_contents")
      .select(FULL_CONTENT_SUMMARY_COLUMNS)
      .eq("space_id", space.id)
      .eq("source_local_id", sourceLocalId)
      .eq("variant", "full"),
  ]);
  if (conceptsResponse.error) throw conceptsResponse.error;
  if (directResponse.error) throw directResponse.error;
  if (fullResponse.error) throw fullResponse.error;
  const spaces = await getAssociatedSpaces({
    client,
    concepts: conceptsResponse.data,
    currentSpace: space,
  });

  const listing = await toSharedNodeListing({
    client,
    nodes: conceptsResponse.data,
    directContents: directResponse.data,
    fullContentSummaries: fullResponse.data,
    spaces,
  });
  const [node] = listing.nodes;
  if (!node) {
    if (conceptsResponse.data.length === 0) return null;
    throw new Error(`${rid} is shared but could not be read`);
  }
  return { node, space: getSharedNodeSpace({ node, spaces: listing.spaces }) };
};

export const listReadableNodeTypes = async ({
  client,
}: {
  client: DGSupabaseClient;
}): Promise<CrossAppNodeSchemaWithRid[]> => {
  const schemas = await getAllPages(
    client
      .from("my_concepts")
      .select()
      .eq("is_schema", true)
      .eq("is_relation", false)
      .not("source_local_id", "is", null)
      .order("id"),
    1000,
  );
  if (!Array.isArray(schemas)) throw schemas;
  const spaceMap = await getSpaceMap(client, [
    ...new Set(schemas.map((schema) => schema.space_id)),
  ]);
  const authorIds = schemas
    .map((schema) => schema.author_id)
    .filter((id) => typeof id === "number");
  const [accountMap, schemaMap] = await Promise.all([
    getAccountMap(client, [...new Set(authorIds)]),
    getConceptMap(
      client,
      [...new Set(schemas.flatMap((schema) => schema.refs))],
      spaceMap,
    ),
  ]);
  return schemas.flatMap((schema) => {
    try {
      return [
        dbNodeSchemaToCrossApp({ schema, spaceMap, accountMap, schemaMap }),
      ];
    } catch (error) {
      console.warn(
        `Skipped node type ${schema.source_local_id} of space ${schema.space_id}:`,
        error,
      );
      return [];
    }
  });
};
