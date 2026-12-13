import { Notice, TFile } from "obsidian";
import { addFile } from "@repo/database/lib/files";
import { isAssetTooLarge } from "@repo/database/lib/assetLimits";
import { getMimeTypeForPath } from "~/utils/mimeType";
import { ensureNodeInstanceId } from "~/utils/nodeInstanceId";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import type { Json } from "@repo/database/dbTypes";
import {
  getSupabaseContext,
  getLoggedInClient,
  getLocalSpaceUri,
  type SupabaseContext,
} from "./supabaseContext";
import { default as DiscourseGraphPlugin } from "~/index";
import { ensurePublishedRelationsAccuracy } from "./publishNode";
import { buildNodeContentsWithEmbeddings } from "./upsertNodesAsContentWithEmbeddings";
import {
  orderConceptsByDependency,
  discourseNodeInstanceToLocalConcept,
  discourseNodeSchemaToLocalConcept,
  discourseRelationTripleSchemaToLocalConcept,
  discourseRelationTypeToLocalConcept,
  relationInstanceToLocalConcept,
} from "./conceptConversion";
import { loadRelations, type RelationsFile } from "~/utils/relationsStore";
import type { RelationInstance } from "~/types";
import {
  filterAvailableSourceSlotValues,
  findStaleSourceSlotNodeIds,
  indexSourceSlotValues,
  SOURCE_SLOT_PROBE_SELECT,
} from "./sourceSlot";
import type { LocalConceptDataInput } from "@repo/database/inputTypes";
import {
  type DiscourseNodeInVault,
  collectDiscourseNodesFromVault,
} from "./getDiscourseNodes";
import { isAcceptedSchema } from "./typeUtils";
import { repairImportedTripleRids } from "./repairTripleRids";
import { diffSchemaIds, findIdsMissingSchema } from "./schemaReconciliation";
import { getTemplatePluginInfo } from "./templates";
import { difference } from "@repo/utils/setOperations";
import { getAllPages } from "@repo/database/lib/pagination";
import {
  CORE_TITLE_PROBE_SELECT,
  partitionByCoreTitle,
} from "@repo/database/lib/coreTitleBackfill";

const DEFAULT_TIME = "1970-01-01";
const CONCEPT_BATCH_SIZE = 50;
export type ChangeType = "title" | "content";

export type ObsidianDiscourseNodeData = {
  file: TFile;
  frontmatter: Record<string, unknown>;
  nodeTypeId: string;
  nodeInstanceId: string;
  created: string;
  last_modified: string;
  changeTypes: ChangeType[];
  sourceDocument?: string;
};

export type DiscourseNodeFileChange = {
  filePath: string;
  changeTypes: ChangeType[];
  oldPath?: string;
};

const getAllNodeInstanceIdsFromSupabase = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<string[]> => {
  try {
    const { data, error } = await supabaseClient
      .from("my_contents")
      .select("source_local_id")
      .eq("space_id", spaceId)
      .eq("scale", "document")
      .not("source_local_id", "is", null);

    if (error) {
      console.error(
        "Failed to get discourse node content from Supabase:",
        error,
      );
      return [];
    }

    const sourceLocalIds =
      data
        ?.map((c: { source_local_id: string | null }) => c.source_local_id)
        .filter((id: string | null): id is string => !!id) || [];

    return [...new Set(sourceLocalIds)];
  } catch (error) {
    console.error("Error in getAllNodeInstanceIdsFromSupabase:", error);
    return [];
  }
};

type DeleteNodesResult = {
  success: boolean;
  errors: {
    concept?: unknown;
    content?: unknown;
    document?: unknown;
    unexpected?: unknown;
  };
};

const deleteNodesFromSupabase = async (
  nodeInstanceIds: string[],
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<DeleteNodesResult> => {
  const result: DeleteNodesResult = {
    success: true,
    errors: {},
  };

  try {
    if (nodeInstanceIds.length === 0) {
      return result;
    }

    const { error: conceptDeleteError } = await supabaseClient
      .from("Concept")
      .delete()
      .eq("space_id", spaceId)
      .in("source_local_id", nodeInstanceIds)
      .eq("is_schema", false);

    if (conceptDeleteError) {
      result.success = false;
      result.errors.concept = conceptDeleteError;
      console.error(
        "Failed to delete concepts from Supabase:",
        conceptDeleteError,
      );
    }

    const { error: contentDeleteError } = await supabaseClient
      .from("Content")
      .delete()
      .eq("space_id", spaceId)
      .in("source_local_id", nodeInstanceIds);

    if (contentDeleteError) {
      result.success = false;
      result.errors.content = contentDeleteError;
      console.error(
        "Failed to delete content from Supabase:",
        contentDeleteError,
      );
    }

    const { error: documentDeleteError } = await supabaseClient
      .from("Document")
      .delete()
      .eq("space_id", spaceId)
      .in("source_local_id", nodeInstanceIds);

    if (documentDeleteError) {
      result.success = false;
      result.errors.document = documentDeleteError;
      console.error(
        "Failed to delete documents from Supabase:",
        documentDeleteError,
      );
    }
  } catch (error) {
    result.success = false;
    result.errors.unexpected = error;
    console.error("Error in deleteNodesFromSupabase:", error);
  }

  return result;
};

const getLastContentSyncTime = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<Date> => {
  const { data } = await supabaseClient
    .from("my_contents")
    .select("last_modified")
    .eq("space_id", spaceId)
    .order("last_modified", { ascending: false })
    .limit(1)
    .maybeSingle();
  return new Date((data?.last_modified || DEFAULT_TIME) + "Z");
};

const getLastNodeSchemaSyncTime = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<Date> => {
  const { data } = await supabaseClient
    .from("my_concepts")
    .select("last_modified")
    .eq("space_id", spaceId)
    .eq("is_schema", true)
    .eq("is_relation", false)
    .order("last_modified", { ascending: false })
    .limit(1)
    .maybeSingle();
  return new Date((data?.last_modified || DEFAULT_TIME) + "Z");
};

const getLastRelationSchemaSyncTime = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<Date> => {
  const { data } = await supabaseClient
    .from("my_concepts")
    .select("last_modified")
    .eq("space_id", spaceId)
    .eq("is_schema", true)
    .eq("is_relation", true)
    .order("last_modified", { ascending: false })
    .limit(1)
    .maybeSingle();
  return new Date((data?.last_modified || DEFAULT_TIME) + "Z");
};

const getLastRelationSyncTime = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
): Promise<Date> => {
  const { data } = await supabaseClient
    .from("my_concepts")
    .select("last_modified")
    .eq("space_id", spaceId)
    .eq("is_schema", false)
    .eq("is_relation", true)
    .order("last_modified", { ascending: false })
    .limit(1)
    .maybeSingle();
  return new Date((data?.last_modified || DEFAULT_TIME) + "Z");
};

// Must run before the schema upsert: a stale schema holding a name makes
// upsert_concepts refuse the local schema with that name.
const deleteStaleSchemasAndFindMissing = async ({
  supabaseClient,
  spaceId,
  localSchemaIds,
}: {
  supabaseClient: DGSupabaseClient;
  spaceId: number;
  localSchemaIds: string[];
}): Promise<Set<string>> => {
  const rows = await getAllPages(
    supabaseClient
      .from("my_concepts")
      .select("source_local_id")
      .eq("space_id", spaceId)
      .eq("is_schema", true)
      .not("source_local_id", "is", null)
      .order("id"),
    1000,
  );
  if (!Array.isArray(rows)) {
    console.error("Could not list schemas in the database:", rows);
    return new Set();
  }
  const { staleSchemaIds, missingSchemaIds } = diffSchemaIds({
    databaseSchemaIds: rows
      .map((row) => row.source_local_id)
      .filter((id): id is string => id !== null),
    localSchemaIds,
  });
  if (staleSchemaIds.size > 0) {
    const { error: deleteError } = await supabaseClient
      .from("Concept")
      .delete()
      .eq("space_id", spaceId)
      .eq("is_schema", true)
      .in("source_local_id", [...staleSchemaIds]);
    if (deleteError)
      console.error("Could not delete stale schemas:", deleteError);
  }
  return missingSchemaIds;
};

// A relation with no schema reference also has is_relation false, since that
// column is derived from the schema, so this probe cannot filter on it.
const findRelationIdsMissingSchema = async ({
  supabaseClient,
  spaceId,
  relationInstances,
  relationTypeIds,
}: {
  supabaseClient: DGSupabaseClient;
  spaceId: number;
  relationInstances: RelationInstance[];
  relationTypeIds: Set<string>;
}): Promise<Set<string>> => {
  const rows = await getAllPages(
    supabaseClient
      .from("my_concepts")
      .select("source_local_id, schema_id")
      .eq("space_id", spaceId)
      .eq("is_schema", false)
      .is("schema_id", null)
      .order("id"),
    1000,
  );
  if (!Array.isArray(rows)) {
    console.error("Could not list concepts with no schema:", rows);
    return new Set();
  }
  return findIdsMissingSchema({
    rows,
    items: relationInstances.map((relation) => ({
      id: relation.id,
      typeId: relation.type,
    })),
    typeIds: relationTypeIds,
  });
};

type BuildChangedNodesOptions = {
  nodes: DiscourseNodeInVault[];
  supabaseClient: DGSupabaseClient;
  context: SupabaseContext;
  changeTypesByPath?: Map<string, ChangeType[]>;
  fullSync?: boolean;
  sourceSlotByNodeId?: Record<string, string>;
  nodeTypeIds?: Set<string>;
};

type BuildChangedNodesResult = {
  changedNodes: ObsidianDiscourseNodeData[];
};

const mergeChangeTypes = (
  base: ChangeType[],
  additional: ChangeType[],
): ChangeType[] => {
  const merged = new Set<ChangeType>([...base, ...additional]);
  return Array.from(merged);
};

const getOrphanedNodeInstanceIds = async ({
  plugin,
  supabaseClient,
  context,
}: {
  plugin: DiscourseGraphPlugin;
  supabaseClient: DGSupabaseClient;
  context: SupabaseContext;
}): Promise<string[]> => {
  const dgNodesInVault = await collectDiscourseNodesFromVault(plugin);
  const vaultNodeIds = new Set(
    dgNodesInVault.map((node) => node.nodeInstanceId),
  );
  const supabaseNodeIds = await getAllNodeInstanceIdsFromSupabase(
    supabaseClient,
    context.spaceId,
  );

  return supabaseNodeIds.filter((nodeId) => !vaultNodeIds.has(nodeId));
};

/**
 * Query database for existing titles (from "direct" variant)
 * Returns a map of nodeInstanceId -> stored filename
 */
const getExistingTitlesFromDatabase = async (
  supabaseClient: DGSupabaseClient,
  spaceId: number,
  nodeInstanceIds: string[],
): Promise<Map<string, string>> => {
  const { data: existingDirectContent, error: directError } =
    await supabaseClient
      .from("my_contents")
      .select("source_local_id, text")
      .eq("space_id", spaceId)
      .eq("variant", "direct")
      .in("source_local_id", nodeInstanceIds);

  if (directError) {
    console.error("Error fetching existing direct content:", directError);
  }

  const titleMap = new Map<string, string>();
  if (existingDirectContent) {
    for (const content of existingDirectContent) {
      if (content.source_local_id && content.text) {
        titleMap.set(content.source_local_id, content.text);
      }
    }
  }

  return titleMap;
};

const detectNodeChanges = (
  node: DiscourseNodeInVault,
  existingTitle: string | undefined,
  lastSyncTime: Date,
): ChangeType[] => {
  const currentFilename = node.file.basename;
  const fileModifiedTime = new Date(node.file.stat.mtime);

  const isNewFile = existingTitle === undefined;
  if (isNewFile) {
    return ["title", "content"];
  }

  const titleChanged = existingTitle !== currentFilename;
  const contentChanged = fileModifiedTime > lastSyncTime;

  const changeTypes: ChangeType[] = [];
  if (titleChanged) {
    changeTypes.push("title");
  }
  if (contentChanged) {
    changeTypes.push("content");
  }

  return changeTypes;
};

const buildChangedNodesFromNodes = async ({
  nodes,
  supabaseClient,
  context,
  changeTypesByPath,
  fullSync = false,
  sourceSlotByNodeId,
  nodeTypeIds,
}: BuildChangedNodesOptions): Promise<BuildChangedNodesResult> => {
  if (nodes.length === 0) {
    return { changedNodes: [] };
  }

  const nodeInstanceIds = nodes.map((node) => node.nodeInstanceId);
  const existingTitleMap = await getExistingTitlesFromDatabase(
    supabaseClient,
    context.spaceId,
    nodeInstanceIds,
  );

  const lastSyncTime = await getLastContentSyncTime(
    supabaseClient,
    context.spaceId,
  );
  const changedNodes: ObsidianDiscourseNodeData[] = [];
  let missingConcepts: Set<string> | undefined;
  let missingCoreTitleIds: Set<string> | undefined;
  let staleSourceSlotIds: Set<string> | undefined;
  let missingSchemaNodeIds: Set<string> | undefined;
  if (fullSync) {
    const existingConceptIds = await getAllPages(
      supabaseClient
        .from("my_concepts")
        .select(
          `${CORE_TITLE_PROBE_SELECT}, ${SOURCE_SLOT_PROBE_SELECT}, schema_id`,
        )
        .eq("space_id", context.spaceId)
        .eq("is_relation", false)
        .eq("is_schema", false)
        .order("id"),
      1000,
    );
    if (Array.isArray(existingConceptIds)) {
      // Here, compensating for concepts that never got upserted
      // Probably due to non-atomicity of upsert of concept and content
      // TODO try to see if there are other cases
      // In particular, using timing when concepts get reordered by dependency
      // may be error-prone
      // fail silently otherwise, there will be other opportunities
      const nodeIds = new Set(nodes.map((n) => n.nodeInstanceId));
      const dbConceptIds = new Set(
        existingConceptIds
          .map((d) => d.source_local_id)
          .filter((id) => id !== null),
      );
      missingConcepts = difference(nodeIds, dbConceptIds);
      missingCoreTitleIds =
        partitionByCoreTitle(existingConceptIds).missingCoreTitleIds;
      if (sourceSlotByNodeId)
        staleSourceSlotIds = findStaleSourceSlotNodeIds({
          rows: existingConceptIds,
          sourceSlotByNodeId,
          spaceId: context.spaceId,
        });
      if (nodeTypeIds)
        missingSchemaNodeIds = findIdsMissingSchema({
          rows: existingConceptIds,
          items: nodes.map((node) => ({
            id: node.nodeInstanceId,
            typeId: node.nodeTypeId,
          })),
          typeIds: nodeTypeIds,
        });
    }
  }

  for (const node of nodes) {
    if (node.frontmatter.importedFromRid) continue;
    const existingTitle = existingTitleMap.get(node.nodeInstanceId);
    const detectedChangeTypes = detectNodeChanges(
      node,
      existingTitle,
      lastSyncTime,
    );
    const overrideChangeTypes = changeTypesByPath?.get(node.file.path) ?? [];
    const mergedChangeTypes =
      overrideChangeTypes.length > 0
        ? mergeChangeTypes(overrideChangeTypes, detectedChangeTypes)
        : detectedChangeTypes;
    const finalChangeTypes = mergedChangeTypes;

    if (
      finalChangeTypes.length === 0 &&
      !missingConcepts?.has(node.nodeInstanceId) &&
      !missingCoreTitleIds?.has(node.nodeInstanceId) &&
      !staleSourceSlotIds?.has(node.nodeInstanceId) &&
      !missingSchemaNodeIds?.has(node.nodeInstanceId)
    ) {
      continue;
    }

    changedNodes.push({
      file: node.file,
      frontmatter: node.frontmatter,
      nodeTypeId: node.nodeTypeId,
      nodeInstanceId: node.nodeInstanceId,
      created: new Date(node.file.stat.ctime).toISOString(),
      last_modified: new Date(node.file.stat.mtime).toISOString(),
      changeTypes: finalChangeTypes,
    });
  }

  return { changedNodes };
};

const indexSourceSlots = ({
  plugin,
  nodes,
  relations,
}: {
  plugin: DiscourseGraphPlugin;
  nodes: DiscourseNodeInVault[];
  relations: RelationInstance[];
}): Record<string, string> =>
  indexSourceSlotValues({
    relations,
    nodes,
    localSpaceUri: getLocalSpaceUri(plugin.app),
    nodeTypesById: Object.fromEntries(
      (plugin.settings.nodeTypes ?? []).map((nodeType) => [
        nodeType.id,
        nodeType,
      ]),
    ),
  });

export const syncAllNodesAndRelations = async (
  plugin: DiscourseGraphPlugin,
  supabaseContext?: SupabaseContext,
  relationsOnly?: boolean,
): Promise<void> => {
  try {
    const context = supabaseContext ?? (await getSupabaseContext(plugin));
    if (!context) {
      throw new Error("Could not create Supabase context");
    }

    const supabaseClient = await getLoggedInClient(plugin);
    if (!supabaseClient) {
      throw new Error("Could not log in to Supabase client");
    }

    const allNodes = await collectDiscourseNodesFromVault(plugin, true);
    const relationInstancesData = await loadRelations(plugin);
    const sourceSlotByNodeId = relationsOnly
      ? undefined
      : indexSourceSlots({
          plugin,
          nodes: allNodes,
          relations: Object.values(relationInstancesData.relations),
        });

    const { changedNodes: changedNodeInstances } = relationsOnly
      ? { changedNodes: [] }
      : await buildChangedNodesFromNodes({
          nodes: allNodes,
          supabaseClient,
          context,
          fullSync: true,
          sourceSlotByNodeId,
          nodeTypeIds: new Set(
            (plugin.settings.nodeTypes ?? []).map((nodeType) => nodeType.id),
          ),
        });

    const accountLocalId = plugin.settings.accountLocalId;
    if (!accountLocalId) {
      throw new Error("accountLocalId not found in plugin settings");
    }

    await convertDgToSupabaseConcepts({
      nodesSince: changedNodeInstances,
      supabaseClient,
      context,
      plugin,
      accountLocalId,
      allNodes,
      fullSync: true,
      relationInstancesData,
      sourceSlotByNodeId,
    });

    // When synced nodes are already published, ensure non-text assets are in storage.
    await syncPublishedNodesAssets(
      plugin,
      changedNodeInstances.filter((node) => node.changeTypes.length > 0),
    );
  } catch (error) {
    console.error("syncAllNodesAndRelations: Process failed:", error);
    throw error;
  }
};

const summarizeFailedConceptUpsertIds = (failedIds: number[]): string => {
  const counts = failedIds.reduce<Record<string, number>>((acc, id) => {
    acc[id] = (acc[id] ?? 0) + 1;
    return acc;
  }, {});

  return Object.entries(counts)
    .map(([id, count]) => `${id}: ${count}`)
    .join(", ");
};

export const upsertConceptBatches = async ({
  concepts,
  supabaseClient,
  spaceId,
}: {
  concepts: LocalConceptDataInput[];
  supabaseClient: DGSupabaseClient;
  spaceId: number;
}): Promise<void> => {
  const batchCount = Math.ceil(concepts.length / CONCEPT_BATCH_SIZE);
  const failures: string[] = [];
  for (let idx = 0; idx < batchCount; idx++) {
    const { data, error } = await supabaseClient.rpc("upsert_concepts", {
      data: concepts.slice(
        idx * CONCEPT_BATCH_SIZE,
        (idx + 1) * CONCEPT_BATCH_SIZE,
      ) as Json,
      v_space_id: spaceId,
    });

    if (error) {
      failures.push(
        `upsert_concepts failed for batch ${idx + 1}/${batchCount}: ${JSON.stringify(error, null, 2)}`,
      );
      continue;
    }

    const failedIds = data.filter((id) => id < 0);
    if (failedIds.length > 0) {
      failures.push(
        `upsert_concepts returned row failures for batch ${idx + 1}/${batchCount}: ${summarizeFailedConceptUpsertIds(failedIds)}`,
      );
    }
  }

  if (failures.length > 0) {
    throw new Error(failures.join("\n"));
  }
};

const convertDgToSupabaseConcepts = async ({
  nodesSince,
  supabaseClient,
  context,
  plugin,
  accountLocalId,
  allNodes,
  fullSync,
  relationInstancesData,
  sourceSlotByNodeId,
}: {
  nodesSince: ObsidianDiscourseNodeData[];
  supabaseClient: DGSupabaseClient;
  context: SupabaseContext;
  plugin: DiscourseGraphPlugin;
  accountLocalId: string;
  allNodes?: DiscourseNodeInVault[];
  fullSync?: boolean;
  relationInstancesData?: RelationsFile;
  sourceSlotByNodeId?: Record<string, string>;
}): Promise<void> => {
  const lastNodeSchemaSync = (
    await getLastNodeSchemaSyncTime(supabaseClient, context.spaceId)
  ).getTime();
  const lastRelationSchemaSync = (
    await getLastRelationSchemaSyncTime(supabaseClient, context.spaceId)
  ).getTime();
  const lastRelationsSync = (
    await getLastRelationSyncTime(supabaseClient, context.spaceId)
  ).getTime();
  const nodeTypes = plugin.settings.nodeTypes ?? [];
  const relationTypes = (plugin.settings.relationTypes ?? []).filter(
    isAcceptedSchema,
  );
  const discourseRelations = (plugin.settings.discourseRelations ?? []).filter(
    isAcceptedSchema,
  );
  allNodes = allNodes ?? (await collectDiscourseNodesFromVault(plugin, true));
  const allNodesById = Object.fromEntries(
    allNodes.map((n) => [n.nodeInstanceId, n]),
  );

  const nodeTypesById = Object.fromEntries(
    nodeTypes.map((nodeType) => [nodeType.id, nodeType]),
  );

  // Missing schemas bypass the modified-time filters below: a refused schema can
  // be older than the newest schema the database holds.
  const missingSchemaIds = fullSync
    ? await deleteStaleSchemasAndFindMissing({
        supabaseClient,
        spaceId: context.spaceId,
        localSchemaIds: [
          ...nodeTypes.map((nodeType) => nodeType.id),
          ...relationTypes.map((relationType) => relationType.id),
          ...discourseRelations.map((relation) => relation.id),
        ],
      })
    : new Set<string>();

  const { isEnabled: templatesEnabled, folderPath: templatesFolderPath } =
    getTemplatePluginInfo(plugin.app);

  let missingTemplateLocalIds = new Set<string | null>();
  if (fullSync && templatesEnabled && templatesFolderPath) {
    const absentTemplates = await supabaseClient
      .from("my_concepts")
      .select("source_local_id,literal_content")
      .eq("is_schema", true)
      .eq("is_relation", false)
      .eq("space_id", context.spaceId)
      .is("literal_content->>template_content", null);
    // could not filter on only absent keys, this includes nulls

    if (absentTemplates.data && absentTemplates.data.length > 0) {
      missingTemplateLocalIds = new Set(
        absentTemplates.data
          .filter(
            (x) =>
              (x.literal_content as Record<string, Json>).template_content !==
              null,
          )
          .map((x) => x["source_local_id"]),
      );
    }
  }

  const nodesTypesToLocalConcepts = await Promise.all(
    nodeTypes
      .filter(
        (nodeType) =>
          nodeType.modified > lastNodeSchemaSync ||
          missingTemplateLocalIds.has(nodeType.id) ||
          missingSchemaIds.has(nodeType.id),
      )
      .map(async (nodeType) => {
        let templateContent: string | undefined;
        if (nodeType.template && templatesEnabled && templatesFolderPath) {
          const templateFilePath = `${templatesFolderPath}/${nodeType.template}.md`;
          const templateFile =
            plugin.app.vault.getAbstractFileByPath(templateFilePath);
          if (templateFile instanceof TFile) {
            templateContent = await plugin.app.vault.read(templateFile);
          }
        }
        return discourseNodeSchemaToLocalConcept({
          accountLocalId,
          userId: context.userId,
          node: nodeType,
          templateContent,
        });
      }),
  );

  const relationTypesById = Object.fromEntries(
    relationTypes.map((relationType) => [relationType.id, relationType]),
  );

  const relationTypesToLocalConcepts = relationTypes
    .filter(
      (relationType) =>
        relationType.modified > lastRelationSchemaSync ||
        missingSchemaIds.has(relationType.id),
    )
    .map((relationType) =>
      discourseRelationTypeToLocalConcept({
        accountLocalId,
        userId: context.userId,
        relationType,
      }),
    );

  const discourseRelationTriplesToLocalConcepts = discourseRelations
    .filter(
      (relationTriple) =>
        relationTriple.modified > lastRelationSchemaSync ||
        missingSchemaIds.has(relationTriple.id) ||
        // resync if type was changed, to update labels in triple
        (relationTypesById[relationTriple.relationshipTypeId]?.modified ?? 0) >
          lastRelationSchemaSync ||
        // resync if source or destination node type was changed, to update names in triple
        (nodeTypesById[relationTriple.sourceId]?.modified ?? 0) >
          lastNodeSchemaSync ||
        (nodeTypesById[relationTriple.destinationId]?.modified ?? 0) >
          lastNodeSchemaSync,
    )
    .map((relation) =>
      discourseRelationTripleSchemaToLocalConcept({
        accountLocalId,
        userId: context.userId,
        relation,
        nodeTypesById,
        relationTypesById,
      }),
    )
    .filter((n) => !!n);

  relationInstancesData =
    relationInstancesData ?? (await loadRelations(plugin));
  const relationInstances = Object.values(relationInstancesData.relations);
  const relationIdsMissingSchema = fullSync
    ? await findRelationIdsMissingSchema({
        supabaseClient,
        spaceId: context.spaceId,
        relationInstances,
        relationTypeIds: new Set(relationTypes.map((type) => type.id)),
      })
    : new Set<string>();
  sourceSlotByNodeId =
    sourceSlotByNodeId ??
    indexSourceSlots({ plugin, nodes: allNodes, relations: relationInstances });
  sourceSlotByNodeId = await filterAvailableSourceSlotValues({
    sourceSlotByNodeId: Object.fromEntries(
      nodesSince.flatMap(({ nodeInstanceId }) => {
        const sourceId = sourceSlotByNodeId?.[nodeInstanceId];
        return sourceId ? [[nodeInstanceId, sourceId]] : [];
      }),
    ),
    client: supabaseClient,
    spaceId: context.spaceId,
    pendingNodeIds: new Set(nodesSince.map((node) => node.nodeInstanceId)),
  });
  const contentsByNodeId = await buildNodeContentsWithEmbeddings({
    obsidianNodes: nodesSince,
    accountLocalId,
    plugin,
  });
  const nodeInstanceToLocalConcepts = nodesSince.map((node) => {
    return {
      ...discourseNodeInstanceToLocalConcept({
        context,
        nodeData: {
          ...node,
          sourceDocument: sourceSlotByNodeId[node.nodeInstanceId],
        },
        nodeTypesById,
      }),
      contents_inline: contentsByNodeId[node.nodeInstanceId],
    };
  });

  const relationInstanceToLocalConcepts = relationInstances
    .filter(
      (relationInstanceData) =>
        !relationInstanceData.importedFromRid &&
        relationInstanceData.tentative !== false &&
        ((relationInstanceData.lastModified || relationInstanceData.created) >
          lastRelationsSync ||
          relationIdsMissingSchema.has(relationInstanceData.id)),
    )
    .map((relationInstanceData) =>
      relationInstanceToLocalConcept({
        context,
        relationTypesById,
        allNodesById,
        relationInstanceData,
      }),
    )
    .filter((n) => !!n);

  const conceptsToUpsert: LocalConceptDataInput[] = [
    ...nodesTypesToLocalConcepts,
    ...relationTypesToLocalConcepts,
    ...discourseRelationTriplesToLocalConcepts,
    ...nodeInstanceToLocalConcepts,
    ...relationInstanceToLocalConcepts,
  ];

  if (conceptsToUpsert.length > 0) {
    const { ordered } = orderConceptsByDependency(conceptsToUpsert);

    await upsertConceptBatches({
      concepts: ordered,
      supabaseClient,
      spaceId: context.spaceId,
    });
  }
  if (fullSync === true) {
    // occasional extra work: Make sure relations that should be published are.
    await ensurePublishedRelationsAccuracy({
      client: supabaseClient,
      context,
      plugin,
      allNodesById,
      relationInstancesData,
    });
  }
};

/**
 * An embedded asset, kept as both halves of what a `FileReference` records: the link the
 * note wrote, and the file that link resolves to.
 *
 * The two differ under Obsidian's default shortest-path setting, where a note embeds
 * `diagram.png` while the file lives at `attachments/diagram.png`. `filepath` has to be
 * what the content says, so a destination can match it without knowing Obsidian's link
 * conventions; `source_path` has to be the vault path, so the folder layout survives an
 * import.
 */
export type EmbeddedAttachment = { link: string; file: TFile };

/** Resolves a note's embeds against the vault, dropping links that resolve to nothing. */
export const findEmbeddedAttachments = (
  plugin: DiscourseGraphPlugin,
  file: TFile,
): EmbeddedAttachment[] => {
  const embeds = plugin.app.metadataCache.getFileCache(file)?.embeds ?? [];
  const byLink = new Map<string, EmbeddedAttachment>();
  for (const { link } of embeds) {
    if (byLink.has(link)) continue;
    const resolved = plugin.app.metadataCache.getFirstLinkpathDest(
      link,
      file.path,
    );
    if (resolved) byLink.set(link, { link, file: resolved });
  }
  return [...byLink.values()];
};

export const syncPublishedNodeAssets = async ({
  plugin,
  client,
  nodeId,
  spaceId,
  file,
  attachments,
}: {
  plugin: DiscourseGraphPlugin;
  client: DGSupabaseClient;
  nodeId: string;
  spaceId: number;
  file: TFile;
  attachments?: EmbeddedAttachment[];
}): Promise<void> => {
  if (attachments === undefined)
    attachments = findEmbeddedAttachments(plugin, file);
  // Always sync non-text assets when node is published to this group
  const existingFiles: string[] = [];
  const existingReferencesReq = await client
    .from("my_file_references")
    .select("*")
    .eq("space_id", spaceId)
    .eq("source_local_id", nodeId);
  if (existingReferencesReq.error) {
    console.error(existingReferencesReq.error);
    return;
  }
  const existingReferencesByPath = Object.fromEntries(
    existingReferencesReq.data.map((ref) => [ref.filepath, ref]),
  ) as Record<string, (typeof existingReferencesReq.data)[0]>;

  for (const { link, file: attachment } of attachments) {
    // The extension comes from the resolved file: a link may be written without one.
    const mimetype = getMimeTypeForPath(attachment.path);
    if (mimetype.startsWith("text/")) continue;
    // Do not use standard upload for large files
    if (isAssetTooLarge(attachment.stat.size)) {
      new Notice(
        `Asset file ${attachment.path} is larger than 6Mb and will not be uploaded`,
      );
      continue;
    }
    // Rows are keyed on the link, so respelling a link replaces the row rather than
    // accumulating one per spelling. Rows predating the split hold a resolved path here,
    // match no link, and the cleanup below drops them: re-publishing corrects them.
    existingFiles.push(link);
    const existingRef = existingReferencesByPath[link];
    // Rewrite the row when its bytes are stale, and also when where it says the file
    // lives is stale. The second case is not about content: a row predating the split
    // carries no `source_path`, and one whose link happens to equal the old stored path
    // would never be corrected, since the asset itself never changed. It also covers an
    // asset moved in the vault while its link stayed the same. Self-limiting: after one
    // sync the recorded path matches and this stops firing.
    if (
      !existingRef ||
      existingRef.source_path !== attachment.path ||
      new Date(existingRef.last_modified + "Z").valueOf() <
        attachment.stat.mtime
    ) {
      const content = await plugin.app.vault.readBinary(attachment);
      await addFile({
        client,
        spaceId,
        sourceLocalId: nodeId,
        fname: link,
        sourcePath: attachment.path,
        mimetype,
        created: new Date(attachment.stat.ctime),
        lastModified: new Date(attachment.stat.mtime),
        content,
      });
    }
  }
  let cleanupCommand = client
    .from("FileReference")
    .delete()
    .eq("space_id", spaceId)
    .eq("source_local_id", nodeId);
  if (existingFiles.length)
    cleanupCommand = cleanupCommand.notIn("filepath", [
      ...new Set(existingFiles),
    ]);
  const cleanupResult = await cleanupCommand;
  // do not fail on cleanup
  if (cleanupResult.error) console.error(cleanupResult.error);
};

/**
 * For nodes that are already published, ensure non-text assets are pushed to
 * storage. Called after content sync so new embeds (e.g. images) get uploaded.
 */
const syncPublishedNodesAssets = async (
  plugin: DiscourseGraphPlugin,
  nodes: ObsidianDiscourseNodeData[],
): Promise<void> => {
  const context = await getSupabaseContext(plugin);
  if (!context) throw new Error("Cannot get context");
  const spaceId = context.spaceId;
  const client = await getLoggedInClient(plugin);
  if (!client) throw new Error("Cannot get client");
  const published = nodes.filter(
    (n) =>
      ((n.frontmatter.publishedToGroups as string[] | undefined)?.length ?? 0) >
      0,
  );
  for (const node of published) {
    try {
      const nodeId = node.frontmatter.nodeInstanceId as string | undefined;
      if (!nodeId) throw new Error("Please sync the node first");
      await syncPublishedNodeAssets({
        plugin,
        client,
        nodeId,
        spaceId,
        file: node.file,
      });
    } catch (error) {
      console.error(
        `Failed to sync published node assets for ${node.file.path}:`,
        error,
      );
    }
  }
};

/**
 * Shared function to sync changed nodes to Supabase
 * Handles content/embedding upsert and concept upsert
 */
const syncChangedNodesToSupabase = async ({
  changedNodes,
  plugin,
  supabaseClient,
  context,
  accountLocalId,
}: {
  changedNodes: ObsidianDiscourseNodeData[];
  plugin: DiscourseGraphPlugin;
  supabaseClient: DGSupabaseClient;
  context: SupabaseContext;
  accountLocalId: string;
}): Promise<void> => {
  await convertDgToSupabaseConcepts({
    nodesSince: changedNodes,
    supabaseClient,
    context,
    plugin,
    accountLocalId,
  });

  // When file changes affect an already-published node, ensure new non-text
  // assets (e.g. images) are pushed to storage.
  try {
    await syncPublishedNodesAssets(plugin, changedNodes);
  } catch (error) {
    console.error(`Failed to sync published node assets`, error);
    new Notice(`Failed to sync published node assets.`);
  }
};

/**
 * Collect discourse nodes from specific file paths
 */
const collectDiscourseNodesFromPaths = async (
  plugin: DiscourseGraphPlugin,
  filePaths: string[],
): Promise<DiscourseNodeInVault[]> => {
  const dgNodes: DiscourseNodeInVault[] = [];

  for (const filePath of filePaths) {
    const file = plugin.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) {
      continue;
    }

    // Only process markdown files
    if (!file.path.endsWith(".md")) {
      continue;
    }

    const cache = plugin.app.metadataCache.getFileCache(file);
    const frontmatter = cache?.frontmatter;

    // Not a discourse node
    if (!frontmatter?.nodeTypeId) {
      continue;
    }

    if (frontmatter.importedFromRid) {
      continue;
    }

    const nodeTypeId = frontmatter.nodeTypeId as string;
    if (!nodeTypeId) {
      continue;
    }

    const nodeInstanceId = await ensureNodeInstanceId(
      plugin,
      file,
      frontmatter as Record<string, unknown>,
    );

    dgNodes.push({
      file,
      frontmatter: frontmatter as Record<string, unknown>,
      nodeTypeId,
      nodeInstanceId,
    });
  }

  return dgNodes;
};

/**
 * Sync specific files by their paths
 * Used by FileChangeListener to sync only changed files
 */
export const syncSpecificFiles = async (
  plugin: DiscourseGraphPlugin,
  filePaths: string[],
): Promise<void> => {
  const changeTypesByPath = new Map<string, ChangeType[]>();
  for (const filePath of filePaths) {
    const existing = changeTypesByPath.get(filePath) ?? [];
    changeTypesByPath.set(filePath, mergeChangeTypes(existing, ["content"]));
  }

  await syncDiscourseNodeChanges(plugin, changeTypesByPath);
};

/**
 * Sync nodes based on explicit file change metadata.
 */
export const syncDiscourseNodeChanges = async (
  plugin: DiscourseGraphPlugin,
  changeTypesByPath: Map<string, ChangeType[]>,
): Promise<void> => {
  try {
    const filePaths = Array.from(changeTypesByPath.keys());

    if (filePaths.length === 0) {
      return;
    }

    const context = await getSupabaseContext(plugin);
    if (!context) {
      throw new Error("Could not create Supabase context");
    }

    const supabaseClient = await getLoggedInClient(plugin);
    if (!supabaseClient) {
      throw new Error("Could not log in to Supabase client");
    }

    const dgNodesInVault = await collectDiscourseNodesFromPaths(
      plugin,
      filePaths,
    );

    if (dgNodesInVault.length === 0) {
      return;
    }

    const { changedNodes } = await buildChangedNodesFromNodes({
      nodes: dgNodesInVault,
      supabaseClient,
      context,
      changeTypesByPath,
    });

    const accountLocalId = plugin.settings.accountLocalId;
    if (!accountLocalId) {
      throw new Error("accountLocalId not found in plugin settings");
    }

    await syncChangedNodesToSupabase({
      changedNodes,
      plugin,
      supabaseClient,
      context,
      accountLocalId,
    });
  } catch (error) {
    console.error("syncDiscourseNodeChanges: Process failed:", error);
    throw error;
  }
};

export const cleanupOrphanedNodes = async (
  plugin: DiscourseGraphPlugin,
): Promise<number> => {
  try {
    const context = await getSupabaseContext(plugin);
    if (!context) {
      throw new Error("Could not create Supabase context");
    }

    const supabaseClient = await getLoggedInClient(plugin);
    if (!supabaseClient) {
      throw new Error("Could not log in to Supabase client");
    }

    const orphanedNodeIds = await getOrphanedNodeInstanceIds({
      plugin,
      supabaseClient,
      context,
    });

    if (orphanedNodeIds.length === 0) {
      return 0;
    }

    const deleteResult = await deleteNodesFromSupabase(
      orphanedNodeIds,
      supabaseClient,
      context.spaceId,
    );

    if (!deleteResult.success) {
      const errorMessages = Object.entries(deleteResult.errors)
        .filter(([, error]) => error !== undefined)
        .map(
          ([table, error]) =>
            `${table}: ${error instanceof Error ? error.message : String(error)}`,
        )
        .join(", ");
      console.error(
        `Partial failure deleting orphaned nodes: ${errorMessages}`,
      );
    }

    return orphanedNodeIds.length;
  } catch (error) {
    console.error("cleanupOrphanedNodes: Process failed:", error);
    return 0;
  }
};

export const initializeSupabaseSync = async (
  plugin: DiscourseGraphPlugin,
): Promise<void> => {
  const context = await getSupabaseContext(plugin);
  if (!context) {
    throw new Error(
      "Failed to initialize Supabase sync: could not create context",
    );
  }

  // Before the sync, so it uploads the repaired triples.
  await repairImportedTripleRids(plugin).catch((error) => {
    console.error("Failed to repair imported triple RIDs:", error);
  });

  await syncAllNodesAndRelations(plugin, context).catch((error) => {
    new Notice(`Initial sync failed: ${error}`);
    console.error("Initial sync failed:", error);
  });

  await cleanupOrphanedNodes(plugin);
};
