import type { FrontMatterCache, TFile } from "obsidian";
import type { default as DiscourseGraphPlugin } from "~/index";
import { getLoggedInClient, getSupabaseContext } from "./supabaseContext";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import {
  getRelationsForNodeInstanceId,
  getFileForNodeInstanceId,
  getFileForNodeInstanceIds,
  loadRelations,
  saveRelations,
  type RelationsFile,
} from "./relationsStore";
import type { RelationInstance } from "~/types";
import {
  EVERYONE_UID,
  getPublicEndpointIds,
  ensurePartialSpaceAccess,
  getAvailableGroupIds,
  getPublishedGroupIdsByRid,
} from "@repo/database/lib/groups";
import {
  findEmbeddedAttachments,
  syncAllNodesAndRelations,
  syncPublishedNodeAssets,
} from "./syncDgNodesToSupabase";
import { isAcceptedSchema, isProvisionalSchema } from "./typeUtils";
import { intersection, difference } from "@repo/utils/setOperations";

import type { DiscourseNodeInVault } from "./getDiscourseNodes";
import type { SupabaseContext } from "./supabaseContext";
import { isWebPublishingEnabled } from "./webPublishing";
import type { TablesInsert } from "@repo/database/dbTypes";

export const getPublishedToGroups = (
  frontmatter: FrontMatterCache | Record<string, unknown>,
): string[] => {
  const publishedToGroups = frontmatter.publishedToGroups as unknown;
  if (!Array.isArray(publishedToGroups)) return [];
  return publishedToGroups.filter((g): g is string => typeof g === "string");
};

// An imported node's `publishedToGroups` is a stale copy from its source; ask its source space.
export const getPublishedGroupsByNode = async <K extends string>({
  client,
  frontmatterByNode,
}: {
  client: DGSupabaseClient;
  frontmatterByNode: Record<K, FrontMatterCache | Record<string, unknown>>;
}): Promise<Record<K, Set<string>>> => {
  const importedRidByNode = Object.fromEntries(
    Object.entries<FrontMatterCache | Record<string, unknown>>(
      frontmatterByNode,
    ).flatMap(([node, fm]) =>
      typeof fm.importedFromRid === "string"
        ? [[node, fm.importedFromRid]]
        : [],
    ),
  );
  const groupIdsByRid = await getPublishedGroupIdsByRid({
    client,
    rids: [...new Set(Object.values(importedRidByNode))],
  });
  return Object.fromEntries(
    Object.entries<FrontMatterCache | Record<string, unknown>>(
      frontmatterByNode,
    ).map(([node, fm]) => {
      const importedRid = importedRidByNode[node];
      return [
        node,
        new Set(
          importedRid === undefined
            ? getPublishedToGroups(fm)
            : (groupIdsByRid[importedRid] ?? []),
        ),
      ];
    }),
  ) as Record<K, Set<string>>;
};

// Group members cannot see a space without a SpaceAccess row, so a grant
// without one cannot be imported.
const getGroupIdsWithSpaceAccess = async ({
  client,
  spaceId,
  groupIds,
}: {
  client: DGSupabaseClient;
  spaceId: number;
  groupIds: string[];
}): Promise<Set<string>> => {
  if (groupIds.length === 0) return new Set();
  const { existing, missing } = await ensurePartialSpaceAccess({
    client,
    groupIds,
    spaceId,
  });
  if (missing)
    console.error("Could not give these groups access to the space", missing);
  return new Set(groupIds.filter((groupId) => groupId in existing));
};

const publishSchema = async ({
  client,
  spaceId,
  nodeTypeId,
  groupId,
}: {
  client: DGSupabaseClient;
  spaceId: number;
  nodeTypeId: string;
  groupId: string;
}): Promise<void> => {
  // Check if schema exists
  const schemaResponse = await client
    .from("Concept")
    .select("source_local_id")
    .eq("space_id", spaceId)
    .eq("is_schema", true)
    .eq("source_local_id", nodeTypeId)
    .maybeSingle();

  if (schemaResponse.error) {
    console.error("Error checking schema existence:", schemaResponse.error);
    return; // Don't fail node publishing if schema check fails
  }

  if (!schemaResponse.data) {
    return; // Schema doesn't exist, skip publishing
  }

  // Publish schema to group via ResourceAccess
  const publishResponse = await client.from("ResourceAccess").upsert(
    {
      account_uid: groupId,
      source_local_id: nodeTypeId,
      space_id: spaceId,
    },
    { ignoreDuplicates: true },
  );

  if (publishResponse.error && publishResponse.error.code !== "23505") {
    // 23505 is duplicate key, which counts as a success.
    console.error("Error publishing schema:", publishResponse.error);
    // Don't throw - schema publishing failure shouldn't block node publishing
  }
};

export const publishNewRelation = async (
  plugin: DiscourseGraphPlugin,
  relation: RelationInstance,
): Promise<boolean> => {
  const client = await getLoggedInClient(plugin);
  if (!client) throw new Error("Cannot get client");
  const context = await getSupabaseContext(plugin);
  if (!context) throw new Error("Cannot get context");
  const sourceFile = getFileForNodeInstanceId(plugin, relation.source);
  const destinationFile = getFileForNodeInstanceId(
    plugin,
    relation.destination,
  );
  if (!sourceFile || !destinationFile) return false;
  const sourceFm =
    plugin.app.metadataCache.getFileCache(sourceFile)?.frontmatter;
  const destinationFm =
    plugin.app.metadataCache.getFileCache(destinationFile)?.frontmatter;
  if (!sourceFm || !destinationFm) return false;

  const relationTriples = plugin.settings.discourseRelations ?? [];
  const triple = relationTriples.find(
    (triple) =>
      triple.relationshipTypeId === relation.type &&
      triple.sourceId === sourceFm.nodeTypeId &&
      triple.destinationId === destinationFm.nodeTypeId,
  );
  if (!triple) return false;
  if (isProvisionalSchema(triple)) return false;
  const relationType = plugin.settings.relationTypes.find(
    (rt) => rt.id === relation.type,
  );
  if (relationType && isProvisionalSchema(relationType)) return false;
  if (relation.tentative === false) return false;
  const resourceIds = [relation.id, relation.type, triple.id];
  const { source: sourceGroups, destination: destinationGroups } =
    await getPublishedGroupsByNode({
      client,
      frontmatterByNode: { source: sourceFm, destination: destinationFm },
    });
  if (!sourceGroups.size || !destinationGroups.size) return false;
  const myGroups = await getAvailableGroupIds(client);
  const targetGroups = await getGroupIdsWithSpaceAccess({
    client,
    spaceId: context.spaceId,
    groupIds: [
      ...intersection(
        new Set(myGroups),
        intersection(sourceGroups, destinationGroups),
      ),
    ],
  });
  if (!targetGroups.size) return false;
  // in that case, sync all relations (only) before publishing
  await syncAllNodesAndRelations(plugin, context, true);
  const entries = [];
  for (const group of targetGroups) {
    for (const id of resourceIds) {
      entries.push({
        account_uid: group,
        source_local_id: id,
        space_id: context.spaceId,
      });
    }
  }
  const publishResponse = await client
    .from("ResourceAccess")
    .upsert(entries, { ignoreDuplicates: true });
  if (publishResponse.error && publishResponse.error.code !== "23505")
    throw publishResponse.error;
  relation.publishedToGroupId = [
    ...new Set([
      ...(relation.publishedToGroupId || []),
      ...targetGroups.values(),
    ]).values(),
  ];
  return true;
};

export const publishNodeRelations = async ({
  plugin,
  client,
  nodeId,
  myGroup,
  spaceId,
}: {
  plugin: DiscourseGraphPlugin;
  client: DGSupabaseClient;
  nodeId: string;
  myGroup: string;
  spaceId: number;
}): Promise<void> => {
  const relations = (
    await getRelationsForNodeInstanceId(plugin, nodeId)
  ).filter((relation) => !relation.importedFromRid);
  const resourceIds: Set<string> = new Set();
  const relationTriples = plugin.settings.discourseRelations ?? [];
  const relevantNodeIds: Set<string> = new Set();
  relations.map((relation) => {
    relevantNodeIds.add(relation.source);
    relevantNodeIds.add(relation.destination);
  });
  const relevantNodeFiles = getFileForNodeInstanceIds(plugin, relevantNodeIds);
  const frontmatterById: Record<string, FrontMatterCache> = {};
  Object.entries(relevantNodeFiles).map(([id, file]: [string, TFile]) => {
    const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
    if (fm !== undefined) frontmatterById[id] = fm;
  });
  // The current node's frontmatter does not list myGroup yet.
  const otherNodeFrontmatterById = Object.fromEntries(
    Object.entries(frontmatterById).filter(
      ([, fm]) => fm.nodeInstanceId !== nodeId,
    ),
  );
  const visibleOtherNodes =
    myGroup === EVERYONE_UID
      ? await getPublicEndpointIds({
          spaceId,
          endpoints: Object.entries(otherNodeFrontmatterById).map(
            ([id, fm]) => ({
              id,
              importedRid:
                typeof fm.importedFromRid === "string"
                  ? fm.importedFromRid
                  : undefined,
            }),
          ),
        })
      : new Set(
          Object.entries(
            await getPublishedGroupsByNode({
              client,
              frontmatterByNode: otherNodeFrontmatterById,
            }),
          )
            .filter(([, groups]) => groups.has(myGroup))
            .map(([id]) => id),
        );
  const relevantNodeTypeById: Record<string, string | undefined> = {};
  Object.entries(frontmatterById).map(([id, fm]) => {
    if (fm.nodeInstanceId !== nodeId && !visibleOtherNodes.has(id)) return;
    relevantNodeTypeById[id] = fm.nodeTypeId as string;
  });
  relations.map((relation) => {
    if (
      myGroup !== EVERYONE_UID &&
      (relation.publishedToGroupId ?? []).includes(myGroup)
    )
      return;
    const triple = relationTriples.find(
      (triple) =>
        triple.relationshipTypeId === relation.type &&
        triple.sourceId === relevantNodeTypeById[relation.source] &&
        triple.destinationId === relevantNodeTypeById[relation.destination],
    );
    if (triple) {
      resourceIds.add(relation.id);
      resourceIds.add(relation.type);
      resourceIds.add(triple.id);
    }
  });
  if (resourceIds.size === 0) return;
  const publishResponse = await client.from("ResourceAccess").upsert(
    [...resourceIds.values()].map((sourceLocalId: string) => ({
      account_uid: myGroup,
      source_local_id: sourceLocalId,
      space_id: spaceId,
    })),
    { ignoreDuplicates: true },
  );
  if (publishResponse.error && publishResponse.error.code !== "23505")
    throw publishResponse.error;
  const relData = await loadRelations(plugin);
  let dataChanged = false;
  relations
    .filter((rel) => resourceIds.has(rel.id))
    .map((rel) => {
      const savedRel = relData.relations[rel.id];
      if (!savedRel) return;
      const publishedTo = savedRel.publishedToGroupId;
      if (!publishedTo) {
        savedRel.publishedToGroupId = [myGroup];
        dataChanged = true;
      } else if (!publishedTo.includes(myGroup)) {
        publishedTo.push(myGroup);
        dataChanged = true;
      }
    });
  if (dataChanged) await saveRelations(plugin, relData);
};

export const publishNode = async ({
  plugin,
  file,
  frontmatter,
  groupId,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
  frontmatter: FrontMatterCache;
  groupId?: string;
}): Promise<void> => {
  const client = await getLoggedInClient(plugin);
  if (!client) throw new Error("Cannot get client");
  const myGroups = new Set(await getAvailableGroupIds(client));
  if (myGroups.size === 0) throw new Error("Cannot get group");
  const existingPublish =
    (frontmatter.publishedToGroups as undefined | string[]) || [];
  // Hopefully temporary workaround for sync bug
  await syncAllNodesAndRelations(plugin);
  const commonGroups = existingPublish.filter((g) => myGroups.has(g));
  const myGroup =
    groupId ?? (commonGroups.length > 0 ? commonGroups : [...myGroups])[0]!;
  if (!myGroups.has(myGroup)) {
    throw new Error("You are not a member of that group");
  }
  return await publishNodeToGroup({ plugin, file, frontmatter, myGroup });
};

export const ensurePublishedRelationsAccuracy = async ({
  client,
  context,
  plugin,
  allNodesById,
  relationInstancesData,
}: {
  client: DGSupabaseClient;
  context: SupabaseContext;
  plugin: DiscourseGraphPlugin;
  allNodesById: Record<string, DiscourseNodeInVault>;
  relationInstancesData: RelationsFile;
}): Promise<void> => {
  const myGroups = await getAvailableGroupIds(client);
  const relationInstances = Object.values(relationInstancesData.relations);
  const syncedRelationIdsResult = await client
    .from("Concept")
    .select("source_local_id")
    .eq("space_id", context.spaceId)
    .eq("is_schema", false)
    .eq("is_relation", true);
  if (syncedRelationIdsResult.error) {
    console.error(
      "Could not get synced relation ids",
      syncedRelationIdsResult.error,
    );
    return;
  }
  const syncedRelationIds = new Set(
    (syncedRelationIdsResult.data || []).map((x) => x.source_local_id!),
  );
  // Also a good time to look at orphan relations
  const existingRelationIds = new Set(relationInstances.map((r) => r.id));
  const orphanRelationIds = difference(syncedRelationIds, existingRelationIds);
  if (orphanRelationIds.size) {
    const r = await client
      .from("Concept")
      .delete()
      .eq("space_id", context.spaceId)
      .in("source_local_id", [...orphanRelationIds]);
    if (!r.error) {
      for (const id of orphanRelationIds) {
        syncedRelationIds.delete(id);
      }
    }
  }
  const ownRelations = relationInstances.filter(
    (r) => !r.importedFromRid && syncedRelationIds.has(r.id),
  );
  let groupsByNodeId: Record<string, Set<string>>;
  try {
    groupsByNodeId = await getPublishedGroupsByNode({
      client,
      frontmatterByNode: Object.fromEntries(
        ownRelations
          .flatMap((r) => [r.source, r.destination])
          .flatMap((id) => {
            const frontmatter = allNodesById[id]?.frontmatter;
            return frontmatter ? [[id, frontmatter]] : [];
          }),
      ),
    });
  } catch (error) {
    // Going on without these groups would delete valid grants. Local-only
    // relations are not reconciled either; the next full sync recovers.
    console.error("Could not get the groups of imported nodes", error);
    return;
  }
  const relationTriples = (plugin.settings.discourseRelations ?? []).filter(
    isAcceptedSchema,
  );
  // A group needs the relation's type and triple to read the relation.
  const schemaIdsOf = (relation: RelationInstance): string[] => {
    const triple = relationTriples.find(
      (triple) =>
        triple.relationshipTypeId === relation.type &&
        triple.sourceId === allNodesById[relation.source]?.nodeTypeId &&
        triple.destinationId === allNodesById[relation.destination]?.nodeTypeId,
    );
    return triple ? [relation.type, triple.id] : [relation.type];
  };
  let changed = false;
  const missingPublishRecords: TablesInsert<"ResourceAccess">[] = [];
  for (const group of myGroups) {
    const publishableRelations = ownRelations.filter(
      (r) =>
        groupsByNodeId[r.source]?.has(group) &&
        groupsByNodeId[r.destination]?.has(group),
    );
    const publishableRelationIds = new Set(
      publishableRelations.map((x) => x.id),
    );
    const publishedIds = await client
      .from("ResourceAccess")
      .select("source_local_id")
      .eq("account_uid", group)
      .eq("space_id", context.spaceId);
    if (publishedIds.error) {
      console.error("Could not get synced relation ids", publishedIds.error);
      continue;
    }
    const publishedLocalIds = new Set(
      (publishedIds.data || []).map((x) => x.source_local_id),
    );
    const publishedRelationIds = intersection(
      syncedRelationIds,
      publishedLocalIds,
    );
    const missingPublishableIds = difference(
      new Set([
        ...publishableRelationIds,
        ...publishableRelations.flatMap(schemaIdsOf),
      ]),
      publishedLocalIds,
    );
    if (missingPublishableIds.size > 0) {
      missingPublishRecords.push(
        ...[...missingPublishableIds].map((source_local_id) => ({
          source_local_id,
          space_id: context.spaceId,
          account_uid: group,
        })),
      );
    }
    const extraPublishableIds = difference(
      publishedRelationIds,
      publishableRelationIds,
    );
    if (extraPublishableIds.size > 0) {
      const r = await client
        .from("ResourceAccess")
        .delete()
        .eq("account_uid", group)
        .eq("space_id", context.spaceId)
        .in("source_local_id", [...extraPublishableIds]);
      if (r.error) console.error(r.error);
      else {
        for (const id of extraPublishableIds) {
          const rel = relationInstancesData.relations[id];
          const pos = (rel?.publishedToGroupId || []).indexOf(group);
          if (pos >= 0) {
            rel!.publishedToGroupId!.splice(pos, 1);
            changed = true;
          }
        }
      }
    }
  }
  let groupIdsWithSpaceAccess = new Set<string>();
  try {
    groupIdsWithSpaceAccess = await getGroupIdsWithSpaceAccess({
      client,
      spaceId: context.spaceId,
      groupIds: [
        ...new Set(missingPublishRecords.map((record) => record.account_uid)),
      ],
    });
  } catch (error) {
    // No early return: the deletes above still need saving.
    console.error("Could not give groups access to the space", error);
  }
  const publishRecords = missingPublishRecords.filter((record) =>
    groupIdsWithSpaceAccess.has(record.account_uid),
  );
  if (publishRecords.length > 0) {
    const r = await client.from("ResourceAccess").upsert(publishRecords);
    if (r.error) console.error(r.error);
    else {
      for (const record of publishRecords) {
        const rel = relationInstancesData.relations[record.source_local_id];
        const group = record.account_uid;
        const pos = (rel?.publishedToGroupId || []).indexOf(group);
        if (rel && pos < 0) {
          if (rel.publishedToGroupId === undefined) rel.publishedToGroupId = [];
          rel.publishedToGroupId.push(group);
          changed = true;
        }
      }
    }
  }
  if (changed) {
    await saveRelations(plugin, relationInstancesData);
  }
};

export const publishNodeToGroup = async ({
  plugin,
  file,
  frontmatter,
  myGroup,
  skipFrontmatterUpdate = false,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
  frontmatter: FrontMatterCache;
  myGroup: string;
  skipFrontmatterUpdate?: boolean;
}): Promise<void> => {
  if (myGroup === EVERYONE_UID && !isWebPublishingEnabled(plugin))
    throw new Error("Web publishing is disabled");
  if (myGroup === EVERYONE_UID && frontmatter.importedFromRid)
    throw new Error(
      "Publish imported nodes from their original graph or vault.",
    );
  const nodeId = frontmatter.nodeInstanceId as string | undefined;
  if (!nodeId) throw new Error("Please sync the node first");
  const context = await getSupabaseContext(plugin);
  if (!context) throw new Error("Cannot get context");
  const spaceId = context.spaceId;
  const client = await getLoggedInClient(plugin);
  if (!client) throw new Error("Cannot get client");
  const existingPublish =
    (frontmatter.publishedToGroups as undefined | string[]) || [];

  const idResponse = await client
    .from("my_contents")
    .select("last_modified")
    .eq("source_local_id", nodeId)
    .eq("space_id", spaceId)
    .eq("variant", "full")
    .maybeSingle();
  if (idResponse.error || !idResponse.data) {
    throw idResponse.error || new Error("no data while fetching node");
  }
  const lastModifiedDb = new Date(
    idResponse.data.last_modified + "Z",
  ).getTime();
  const attachments = findEmbeddedAttachments(plugin, file);
  const lastModified = Math.max(
    file.stat.mtime,
    ...attachments.map((a) => a.file.stat.mtime),
  );

  const skipPublishAccess =
    myGroup !== EVERYONE_UID &&
    existingPublish.includes(myGroup) &&
    lastModified <= lastModifiedDb;

  if (!skipPublishAccess) {
    const publishSpaceResponse = await client.from("SpaceAccess").upsert(
      {
        account_uid: myGroup,
        space_id: spaceId,
        permissions: "partial",
      },
      { ignoreDuplicates: true },
    );
    if (
      publishSpaceResponse.error &&
      publishSpaceResponse.error.code !== "23505"
    )
      throw publishSpaceResponse.error;

    const publishResponse = await client.from("ResourceAccess").upsert(
      {
        account_uid: myGroup,
        source_local_id: nodeId,
        space_id: spaceId,
      },
      { ignoreDuplicates: true },
    );
    if (publishResponse.error && publishResponse.error.code !== "23505")
      throw publishResponse.error;

    const nodeTypeId = frontmatter.nodeTypeId as string | undefined;
    if (nodeTypeId) {
      await publishSchema({
        client,
        spaceId,
        nodeTypeId,
        groupId: myGroup,
      });
    }
  }
  // After SpaceAccess: group members cannot import a grant without it.
  try {
    await publishNodeRelations({ plugin, client, nodeId, myGroup, spaceId });
  } catch (error) {
    // do not fail to publish node for that reason
    console.error("Could not publish relations", error);
  }
  await syncPublishedNodeAssets({
    plugin,
    client,
    nodeId,
    spaceId,
    file,
    attachments,
  });
  if (!skipFrontmatterUpdate && !existingPublish.includes(myGroup)) {
    await plugin.app.fileManager.processFrontMatter(
      file,
      (fm: Record<string, unknown>) => {
        const current = getPublishedToGroups(fm);
        if (!current.includes(myGroup)) {
          fm.publishedToGroups = [...current, myGroup];
        }
      },
    );
  }
};
