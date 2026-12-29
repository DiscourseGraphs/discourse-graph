import {
  CrossAppNodeWithRid,
  CrossAppNodeSchema,
  CrossAppNodeSchemaWithRid,
  CrossAppRelationTypeSchema,
  CrossAppRelationTripleSchema,
  CrossAppRelation,
} from "../crossAppContracts";
import type { Json, Tables } from "../dbTypes";
import type { ColumnRow } from "../inputTypes";
import { resolveSchemaFormat } from "@repo/utils/resolveSchemaFormat";
import type { DGSupabaseClient } from "./client";
import { extractContentFromTitle } from "./extractContentFromTitle";
import { ridToSpaceUriAndLocalId, spaceUriAndLocalIdToRid, isRid } from "./rid";

type Concept = ColumnRow<"Concept">;

type DbSlotTarget = Pick<Concept, "id" | "space_id" | "source_local_id">;

export type DbNodeConcept = Pick<
  Concept,
  | "is_schema"
  | "last_modified"
  | "literal_content"
  | "schema_id"
  | "source_local_id"
  | "space_id"
  | "reference_content"
> & {
  concepts_of_relation?: DbSlotTarget[];
};
export type DbNodeContent = Pick<
  Tables<"my_contents">,
  | "author_id"
  | "created"
  | "last_modified"
  | "source_local_id"
  | "space_id"
  | "text"
  | "variant"
>;
type DbNodeContentSummary = Pick<
  Tables<"my_contents">,
  "last_modified" | "source_local_id" | "space_id"
>;

export type DbNodeRows = {
  nodes: DbNodeConcept[];
  directContents: DbNodeContent[];
  fullContentSummaries: DbNodeContentSummary[];
};

export type DbNodeRow = {
  concept: DbNodeConcept;
  direct: DbNodeContent | undefined;
  fullLastModified: string | null;
};

export const getConceptMap = async (
  client: DGSupabaseClient,
  conceptIds: number[],
  spaceMap: Record<number, string>,
): Promise<Record<number, string>> => {
  if (conceptIds.length === 0) return {};
  const request = await client
    .from("my_concepts")
    .select("id, space_id, source_local_id, is_schema, is_relation")
    .in("id", conceptIds)
    .not("source_local_id", "is", null);
  if (request.error) throw request.error;
  return Object.fromEntries(
    (request.data || [])
      // eslint-disable-next-line @typescript-eslint/naming-convention
      .map(({ id, source_local_id, space_id, is_schema, is_relation }) => {
        const spaceUri: string | undefined = spaceMap[space_id ?? 0];
        return [
          id!,
          spaceUri !== undefined
            ? spaceUriAndLocalIdToRid(
                spaceUri,
                source_local_id,
                is_schema ? "schema" : is_relation ? "relation" : "note",
              )
            : undefined,
        ];
      })
      .filter(([, rid]) => rid !== undefined) as [number, string][],
  );
};

const getSchemaFormatMap = async (
  client: DGSupabaseClient,
  schemaIds: number[],
): Promise<Record<number, string>> => {
  if (schemaIds.length === 0) return {};
  const { data, error } = await client
    .from("my_concepts")
    .select(
      "id, format:literal_content->>format, sourceDataFormat:literal_content->source_data->>format",
    )
    .in("id", schemaIds);
  if (error) throw error;
  return Object.fromEntries(
    data.map(({ id, format, sourceDataFormat }) => [
      id,
      resolveSchemaFormat({ format, sourceDataFormat }),
    ]),
  );
};

// A batch of ids returns at most that many rows. The batch must stay below the API's
// 1,000-row response limit, which truncates without error. It also keeps the id list,
// sent in the URL, short.
const SLOT_TARGET_BATCH_SIZE = 200;

const getSlotTargetMap = async (
  client: DGSupabaseClient,
  conceptIds: number[],
): Promise<Record<number, DbSlotTarget>> => {
  const slotTargetMap: Record<number, DbSlotTarget> = {};
  for (let i = 0; i < conceptIds.length; i += SLOT_TARGET_BATCH_SIZE) {
    const { data, error } = await client
      .from("my_concepts")
      .select("id, space_id, source_local_id")
      .in("id", conceptIds.slice(i, i + SLOT_TARGET_BATCH_SIZE));
    if (error) throw error;
    data.forEach((target) => {
      slotTargetMap[target.id] = target;
    });
  }
  return slotTargetMap;
};

export const getAccountMap = async (
  client: DGSupabaseClient,
  accountIds: number[],
): Promise<Record<number, string>> => {
  const request = await client
    .from("my_accounts")
    .select("id,account_local_id")
    .in("id", accountIds);
  if (request.error) throw request.error;
  return Object.fromEntries(
    (request.data || []).map(({ id, account_local_id }) => [
      id!,
      account_local_id!,
    ]),
  );
};

export const getSpaceMap = async (
  client: DGSupabaseClient,
  spaceIds?: number[],
): Promise<Record<number, string>> => {
  let query = client.from("my_spaces").select("id, url");
  if (spaceIds !== undefined) query = query.in("id", [...spaceIds]);

  const { data, error } = await query;
  if (error) throw error;
  if (!data) throw new Error("Missing spaces");
  return Object.fromEntries(data.map(({ id, url }) => [id!, url!]));
};

const asSimpleLocalId = (
  rid: string | undefined,
  spaceUrl: string | undefined,
  optional?: boolean,
): string | undefined => {
  if (rid === undefined) return undefined;
  if (!isRid(rid)) return rid;
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(rid);
  if (spaceUrl === spaceUri) return sourceLocalId;
  if (optional !== true) throw new Error("Unexpected spaceUri");
  return rid;
};

export const dbNodeSchemaToCrossApp = ({
  schema,
  spaceMap,
  accountMap,
  schemaMap,
}: {
  schema: Concept;
  spaceMap: Record<number, string>;
  accountMap: Record<number, string>;
  schemaMap: Record<number, string>;
}): CrossAppNodeSchemaWithRid => {
  const referenceContent = (schema.reference_content ?? {}) as Record<
    string,
    number
  >;
  const {
    template,
    template_content,
    roles,
    format,
    color,
    importedFromRid,
    ...other
  } = schema.literal_content as Record<string, Json>;
  const authorId = accountMap[schema.author_id || 0];
  if (authorId === undefined) throw new Error("Missing author");
  const spaceUrl = spaceMap[schema.space_id];
  if (spaceUrl === undefined) throw new Error("Missing space");
  const rid = spaceUriAndLocalIdToRid(
    spaceUrl,
    schema.source_local_id!,
    "schema",
  );
  const slotDefinitions = Object.fromEntries(
    ((roles as string[] | undefined) ?? []).map((r) => [
      r,
      asSimpleLocalId(schemaMap[referenceContent[r] ?? 0], spaceUrl),
    ]),
  );
  return {
    rid,
    localId: schema.source_local_id!,
    createdAt: new Date(schema.created + "Z"),
    modifiedAt: new Date(schema.last_modified + "Z"),
    label: schema.name,
    metadata: other,
    template: template_content as string | undefined,
    templateTitle: template as string | undefined,
    format: format as string | undefined,
    color: color as string | undefined,
    importedFromRid:
      typeof importedFromRid === "string" ? importedFromRid : undefined,
    authorId,
    slotDefinitions,
  };
};

export const dbNodeSchemasToCrossApp = async ({
  client,
  schemas,
  spaceMap,
  accountMap,
}: {
  client: DGSupabaseClient;
  schemas: Concept[];
  spaceMap?: Record<number, string>;
  accountMap?: Record<number, string>;
}): Promise<CrossAppNodeSchema[]> => {
  if (spaceMap === undefined) spaceMap = await getSpaceMap(client);
  if (accountMap === undefined) {
    const authorIds = new Set<number>(
      schemas.map((r) => r.author_id).filter((id) => typeof id === "number"),
    );
    accountMap = await getAccountMap(client, [...authorIds]);
  }
  const referredSchemaIds = schemas.flatMap((schema) => schema.refs);
  const schemaMap = await getConceptMap(client, referredSchemaIds, spaceMap);
  return schemas.map((schema) =>
    dbNodeSchemaToCrossApp({ schema, spaceMap, accountMap, schemaMap }),
  );
};

const getResourceKey = (row: {
  space_id: number | null;
  source_local_id: string | null;
}): string => `${row.space_id}:${row.source_local_id}`;

const normalizeUtcTimestamp = (timestamp: string | null): string | null => {
  if (!timestamp) return null;
  const date = new Date(`${timestamp}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const getLatestTimestamp = (timestamps: (string | null)[]): string | null => {
  const validTimestamps = timestamps
    .map(normalizeUtcTimestamp)
    .filter((timestamp): timestamp is string => typeof timestamp === "string");
  if (validTimestamps.length === 0) return null;
  return validTimestamps.reduce((latest, timestamp) =>
    timestamp > latest ? timestamp : latest,
  );
};

const getCoreTitle = (concept: DbNodeConcept): string | null => {
  const coreTitle = (concept.literal_content as Record<string, Json>)
    .core_title;
  return typeof coreTitle === "string" ? coreTitle : null;
};

const groupDbNodeRows = ({
  nodes,
  directContents,
  fullContentSummaries,
}: DbNodeRows): DbNodeRow[] => {
  const directByResource = new Map<string, DbNodeContent>();
  directContents.forEach((content) => {
    if (
      typeof content.space_id !== "number" ||
      typeof content.source_local_id !== "string" ||
      content.variant !== "direct"
    )
      return;
    directByResource.set(getResourceKey(content), content);
  });

  const fullModifiedByResource = new Map<string, string | null>();
  fullContentSummaries.forEach((summary) => {
    if (
      typeof summary.space_id !== "number" ||
      typeof summary.source_local_id !== "string"
    )
      return;
    fullModifiedByResource.set(getResourceKey(summary), summary.last_modified);
  });

  return nodes.map((concept) => ({
    concept,
    direct: directByResource.get(getResourceKey(concept)),
    fullLastModified:
      fullModifiedByResource.get(getResourceKey(concept)) ?? null,
  }));
};

export const dbNodeToCrossApp = ({
  row: { concept, direct, fullLastModified },
  spaceMap,
  accountMap,
  schemaMap,
  formatMap,
  slotTargetMap,
}: {
  row: DbNodeRow;
  spaceMap: Record<number, string>;
  accountMap: Record<number, string>;
  schemaMap: Record<number, string>;
  formatMap: Record<number, string>;
  slotTargetMap: Record<number, DbSlotTarget>;
}): CrossAppNodeWithRid => {
  if (concept.is_schema !== false) throw new Error("Not a node instance");
  if (concept.schema_id === null) throw new Error("Missing node type");
  if (typeof concept.source_local_id !== "string")
    throw new Error("Missing local id");
  const spaceUrl = spaceMap[concept.space_id];
  if (spaceUrl === undefined) throw new Error("Missing space");
  if (direct === undefined) throw new Error("Missing direct content");

  const created = normalizeUtcTimestamp(direct.created);
  if (created === null) throw new Error("Missing created date");
  const modifiedAt =
    getLatestTimestamp([
      concept.last_modified,
      direct.last_modified,
      fullLastModified,
    ]) ?? created;

  const rid = spaceUriAndLocalIdToRid(
    spaceUrl,
    concept.source_local_id,
    "note",
  );

  const referenceContent = concept.reference_content as Record<string, number>;
  const slotTargets =
    concept.concepts_of_relation ??
    Object.values(referenceContent).flatMap((id) => slotTargetMap[id] ?? []);
  const nodeRidById = Object.fromEntries(
    slotTargets.map((c) => {
      if (c.space_id === concept.space_id)
        return [c.id, c.source_local_id ?? undefined];
      const slotSpaceUrl = spaceMap[c.space_id];
      if (!slotSpaceUrl || !c.source_local_id) return [c.id, undefined];
      return [
        c.id,
        // To be reviewed if we have relations of relations
        spaceUriAndLocalIdToRid(slotSpaceUrl, c.source_local_id, "note"),
      ];
    }),
  );
  const slots = Object.fromEntries(
    Object.entries(referenceContent)
      .map(([k, v]) => [k, nodeRidById[v]])
      .filter(([, v]) => v !== undefined) as [string, string][],
  );

  const authorId = accountMap[direct.author_id || 0];
  if (authorId === undefined) throw new Error("Missing author");
  const coreTitle =
    getCoreTitle(concept) ??
    extractContentFromTitle(formatMap[concept.schema_id] ?? "", direct.text);
  const nodeType = asSimpleLocalId(schemaMap[concept.schema_id], spaceUrl);
  if (nodeType === undefined) throw new Error("Missing node type");
  return {
    rid,
    localId: concept.source_local_id,
    createdAt: new Date(created),
    modifiedAt: new Date(modifiedAt),
    authorId,
    nodeType,
    coreTitle,
    content: { direct: { value: direct.text } },
    slots: Object.keys(slots).length > 0 ? slots : undefined,
    sourceData: (concept.literal_content as Record<string, Json>).source_data,
  };
};

export const dbNodesToCrossApp = async ({
  client,
  nodes,
  directContents,
  fullContentSummaries,
  spaceMap,
}: DbNodeRows & {
  client: DGSupabaseClient;
  spaceMap: Record<number, string>;
}): Promise<CrossAppNodeWithRid[]> => {
  const authorIds = new Set<number>(
    directContents
      .map((c) => c.author_id)
      .filter((id) => typeof id === "number"),
  );
  const getSchemaIds = (concepts: DbNodeConcept[]): number[] => [
    ...new Set<number>(
      concepts.map((c) => c.schema_id).filter((id) => typeof id === "number"),
    ),
  ];
  const slotTargetIds = new Set<number>(
    nodes
      .filter((n) => n.concepts_of_relation === undefined)
      .flatMap((n) =>
        Object.values(n.reference_content as Record<string, Json>),
      )
      .filter((id) => typeof id === "number"),
  );
  const [accountMap, schemaMap, formatMap, slotTargetMap] = await Promise.all([
    getAccountMap(client, [...authorIds]),
    getConceptMap(client, getSchemaIds(nodes), spaceMap),
    getSchemaFormatMap(
      client,
      getSchemaIds(nodes.filter((n) => getCoreTitle(n) === null)),
    ),
    getSlotTargetMap(client, [...slotTargetIds]),
  ]);
  return groupDbNodeRows({
    nodes,
    directContents,
    fullContentSummaries,
  }).flatMap((row) => {
    try {
      return [
        dbNodeToCrossApp({
          row,
          spaceMap,
          accountMap,
          schemaMap,
          formatMap,
          slotTargetMap,
        }),
      ];
    } catch (error) {
      console.warn(
        `Skipped node ${row.concept.source_local_id} of space ${row.concept.space_id}:`,
        error,
      );
      return [];
    }
  });
};

export const dbRelationTypeSchemaToCrossApp = (
  schema: Concept,
  spaceMap: Record<number, string>,
  accountMap: Record<number, string>,
): CrossAppRelationTypeSchema => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { roles, label, complement, color, importedFromRid, ...other } =
    schema.literal_content as Record<string, Json>;
  const authorId = accountMap[schema.author_id || 0];
  if (authorId === undefined) throw new Error("Missing author");
  const spaceUrl = spaceMap[schema.space_id];
  if (spaceUrl === undefined) throw new Error("Missing space");
  const rid = spaceUriAndLocalIdToRid(
    spaceUrl,
    schema.source_local_id!,
    "schema",
  );
  return {
    rid,
    localId: schema.source_local_id!,
    createdAt: new Date(schema.created + "Z"),
    modifiedAt: new Date(schema.last_modified + "Z"),
    metadata: other,
    label: label as string,
    complement: complement as string,
    color: color as string | undefined,
    importedFromRid:
      typeof importedFromRid === "string" ? importedFromRid : undefined,
    authorId,
  };
};

export const dbRelationTypeSchemasToCrossApp = async ({
  client,
  schemas,
  spaceMap,
  accountMap,
}: {
  client: DGSupabaseClient;
  schemas: Concept[];
  spaceMap?: Record<number, string>;
  accountMap?: Record<number, string>;
}): Promise<CrossAppRelationTypeSchema[]> => {
  if (spaceMap === undefined) spaceMap = await getSpaceMap(client);
  if (accountMap === undefined) {
    const authorIds = new Set<number>(
      schemas.map((r) => r.author_id).filter((id) => typeof id === "number"),
    );
    accountMap = await getAccountMap(client, [...authorIds]);
  }

  return schemas.map((r) =>
    dbRelationTypeSchemaToCrossApp(r, spaceMap, accountMap),
  );
};

export const dbRelationTripleSchemaToCrossApp = ({
  schema,
  spaceMap,
  accountMap,
  conceptMap,
}: {
  schema: Concept;
  spaceMap: Record<number, string>;
  accountMap: Record<number, string>;
  conceptMap: Record<number, string>;
}): CrossAppRelationTripleSchema => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { roles, label, complement, importedFromRid, ...other } =
    schema.literal_content as Record<string, Json>;
  const authorId = accountMap[schema.author_id || 0];
  if (authorId === undefined) throw new Error("Missing author");
  const references = (schema.reference_content ?? {}) as Record<string, number>;
  const spaceUrl = spaceMap[schema.space_id];
  if (spaceUrl === undefined) throw new Error("Missing space");
  const rid = spaceUriAndLocalIdToRid(
    spaceUrl,
    schema.source_local_id!,
    "schema",
  );
  const relation = asSimpleLocalId(
    conceptMap[references["relation_type"] ?? 0],
    spaceUrl,
  );
  const sourceType = asSimpleLocalId(
    conceptMap[references["source"] ?? 0],
    spaceUrl,
  );
  const destinationType = asSimpleLocalId(
    conceptMap[references["destination"] ?? 0],
    spaceUrl,
  );
  if (sourceType === undefined) throw new Error("Missing source type");
  if (destinationType === undefined)
    throw new Error("Missing destination type");
  const base = {
    rid,
    localId: schema.source_local_id!,
    createdAt: new Date(schema.created + "Z"),
    modifiedAt: new Date(schema.last_modified + "Z"),
    metadata: other,
    importedFromRid:
      typeof importedFromRid === "string" ? importedFromRid : undefined,
    authorId,
    sourceType,
    destinationType,
  };
  if (relation) {
    return {
      ...base,
      relation,
    };
  } else {
    if (typeof label !== "string" || typeof complement !== "string")
      throw new Error("Missing either relation_type or relation_type data");
    return {
      ...base,
      label,
      complement,
    };
  }
};

export const dbRelationTripleSchemasToCrossApp = async ({
  client,
  schemas,
  spaceMap,
  accountMap,
  conceptMap,
}: {
  client: DGSupabaseClient;
  schemas: Concept[];
  spaceMap?: Record<number, string>;
  accountMap?: Record<number, string>;
  conceptMap?: Record<number, string>;
}): Promise<CrossAppRelationTripleSchema[]> => {
  if (spaceMap === undefined) spaceMap = await getSpaceMap(client);
  if (accountMap === undefined) {
    const authorIds = new Set<number>(
      schemas.map((r) => r.author_id).filter((id) => typeof id === "number"),
    );
    accountMap = await getAccountMap(client, [...authorIds]);
  }
  if (conceptMap === undefined) {
    const schemaIds = schemas
      .map((r) => {
        const refs = (r.reference_content ?? {}) as Record<
          string,
          number | number[]
        >;
        return [
          refs["source"] ?? [],
          refs["destination"] ?? [],
          refs["relation_type"] ?? [],
        ];
      })
      .flat(2);
    conceptMap = await getConceptMap(client, [...new Set(schemaIds)], spaceMap);
  }

  return schemas.map((schema) =>
    dbRelationTripleSchemaToCrossApp({
      schema,
      spaceMap,
      accountMap,
      conceptMap,
    }),
  );
};

export const dbRelationToCrossApp = ({
  relation,
  spaceMap,
  accountMap,
  conceptMap,
}: {
  relation: Concept;
  spaceMap: Record<number, string>;
  accountMap: Record<number, string>;
  conceptMap: Record<number, string>;
}): CrossAppRelation => {
  const authorId = accountMap[relation.author_id || 0];
  if (authorId === undefined) throw new Error("Missing author");
  const references = (relation.reference_content ?? {}) as Record<
    string,
    number
  >;
  const spaceUrl = spaceMap[relation.space_id];
  if (spaceUrl === undefined) throw new Error("Missing space");
  const rid = spaceUriAndLocalIdToRid(
    spaceUrl,
    relation.source_local_id!,
    "relation",
  );
  const relationType = asSimpleLocalId(
    conceptMap[relation.schema_id || 0],
    spaceUrl,
  );
  if (relationType === undefined) throw new Error("Missing relationType");
  const source = asSimpleLocalId(
    conceptMap[references["source"] || 0],
    spaceUrl,
    true,
  );
  if (source === undefined) throw new Error("Missing source");
  const destination = asSimpleLocalId(
    conceptMap[references["destination"] || 0],
    spaceUrl,
    true,
  );
  if (destination === undefined) throw new Error("Missing destination");

  return {
    rid,
    localId: relation.source_local_id!,
    authorId,
    createdAt: new Date(relation.created + "Z"),
    modifiedAt: new Date(relation.last_modified + "Z"),
    source,
    destination,
    relationType,
  };
};

export const dbRelationsToCrossApp = async ({
  client,
  relations,
  accountMap,
  conceptMap,
  spaceMap,
}: {
  client: DGSupabaseClient;
  relations: Concept[];
  accountMap?: Record<number, string>;
  conceptMap?: Record<number, string>;
  spaceMap?: Record<number, string>;
}): Promise<CrossAppRelation[]> => {
  if (accountMap === undefined) {
    const authorIds = new Set<number>(
      relations.map((r) => r.author_id).filter((id) => typeof id === "number"),
    );
    accountMap = await getAccountMap(client, [...authorIds]);
  }
  if (spaceMap === undefined) {
    spaceMap = await getSpaceMap(client);
  }
  if (conceptMap === undefined) {
    const nodeIds = relations
      .map((r) => {
        const refs = (r.reference_content ?? {}) as Record<
          string,
          number | number[]
        >;
        return [refs["source"] ?? [], refs["destination"] ?? []];
      })
      .flat(2);
    const schemaIds = relations
      .map((r) => r.schema_id)
      .filter((id) => id !== null);
    conceptMap = await getConceptMap(
      client,
      [...new Set([...schemaIds, ...nodeIds])],
      spaceMap,
    );
  }
  return relations.map((relation) =>
    dbRelationToCrossApp({ relation, spaceMap, accountMap, conceptMap }),
  );
};
