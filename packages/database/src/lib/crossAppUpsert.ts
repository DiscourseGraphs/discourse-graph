import type { PostgrestError } from "@supabase/supabase-js";
import type { ZodIssue } from "zod";
import type {
  CrossAppBase,
  CrossAppRelationTypeSchema,
  CrossAppUpsertData,
  LocalId,
} from "../crossAppContracts";
import { crossAppUpsertDataValidator } from "../crossAppValidators";
import type { Json, Tables } from "../dbTypes";
import type { LocalConceptDataInput } from "../inputTypes";
import {
  crossAppNodeSchemaToDbConcept,
  crossAppNodeToDbConcept,
  crossAppRelationToDbConcept,
  crossAppRelationTripleSchemaToDbConcept,
  crossAppRelationTypeSchemaToDbConcept,
  DEFAULT_EMBEDDING_NAME,
} from "./crossAppConverters";
import { isRid, ridToSpaceUriAndLocalId } from "./rid";

const UPSERT_KINDS = crossAppUpsertDataValidator.keyof().options;

type UpsertKind = (typeof UPSERT_KINDS)[number];

type ItemOf<K extends UpsertKind> = NonNullable<CrossAppUpsertData[K]>[number];

// Fields the contract allows but no converter writes yet. They are refused, not
// dropped. Remove an entry once the route writes that field.
const UNWRITTEN_FIELDS: { [K in UpsertKind]?: keyof ItemOf<K> } = {
  nodeSchemas: "metadata",
  relationTypeSchemas: "metadata",
  relationTripleSchemas: "metadata",
  nodes: "assets",
};

const UNWRITTEN_FIELD_MESSAGE = "This route does not write this field yet";

type UpsertIssue = { path: (string | number)[]; message: string };

type UpsertEntry = {
  localId: LocalId;
  kind: UpsertKind;
  concept: LocalConceptDataInput;
  references: string[];
};

type UpsertFailure = Pick<UpsertEntry, "localId" | "kind"> & {
  reason: "unique_conflict" | "error" | "dependency_failed";
};

type UpsertResults = {
  upserted: Record<LocalId, number>;
  failed: UpsertFailure[];
};

export type StoredSchema = Pick<
  Tables<"my_concepts">,
  "source_local_id" | "literal_content" | "is_relation"
>;

type RelationLabels = Pick<CrossAppRelationTypeSchema, "label" | "complement">;

const upsertItems = (
  data: CrossAppUpsertData,
): { kind: UpsertKind; index: number; item: CrossAppBase }[] =>
  UPSERT_KINDS.flatMap((kind) => {
    const items: CrossAppBase[] = data[kind] ?? [];
    return items.map((item, index) => ({ kind, index, item }));
  });

const toUpsertIssues = (issue: ZodIssue): UpsertIssue[] => {
  if (issue.code === "invalid_union") {
    // A union reports its failure at its own path; the branch with the fewest
    // issues is the one the caller meant, and its issues name the field.
    const closest = issue.unionErrors.reduce((best, error) =>
      error.issues.length < best.issues.length ? error : best,
    );
    return closest.issues.flatMap(toUpsertIssues);
  }
  return [{ path: issue.path, message: issue.message }];
};

const findItemIssues = ({
  data,
  spaceUrl,
}: {
  data: CrossAppUpsertData;
  spaceUrl: string;
}): UpsertIssue[] => {
  const seen = new Set<LocalId>();
  return upsertItems(data).flatMap(({ kind, index, item }) => {
    const issues: UpsertIssue[] = [];
    const unwritten = UNWRITTEN_FIELDS[kind];
    if (seen.has(item.localId))
      issues.push({
        path: [kind, index, "localId"],
        message: "Another item in the body has this local id",
      });
    seen.add(item.localId);
    const ridParts =
      item.rid === undefined ? undefined : ridToSpaceUriAndLocalId(item.rid);
    // An item's own rid sets the space its row is written to, so it must name
    // the space in the path. A RID used as a reference may name any space.
    if (ridParts !== undefined && ridParts.spaceUri !== spaceUrl)
      issues.push({
        path: [kind, index, "rid"],
        message: "The rid names a space other than the one in the path",
      });
    else if (ridParts !== undefined && ridParts.sourceLocalId !== item.localId)
      issues.push({
        path: [kind, index, "rid"],
        message: "The rid names a local id other than the item's localId",
      });
    if (unwritten !== undefined && unwritten in item)
      issues.push({
        path: [kind, index, unwritten],
        message: UNWRITTEN_FIELD_MESSAGE,
      });
    return issues;
  });
};

// upsert_concepts stores every inline content with scale "document", so another
// scale is refused, not rewritten.
const findContentScaleIssues = (data: CrossAppUpsertData): UpsertIssue[] =>
  (data.nodes ?? []).flatMap((node, index) =>
    Object.entries(node.content).flatMap(([variant, content]) =>
      content.scale === undefined || content.scale === "document"
        ? []
        : [
            {
              path: ["nodes", index, "content", variant, "scale"],
              message: "This route stores inline content as a document",
            },
          ],
    ),
  );

// No converter writes an inline content's own rid: the content goes to its
// node's space under its localId, or its node's when it has none.
const findContentRidIssues = (data: CrossAppUpsertData): UpsertIssue[] =>
  (data.nodes ?? []).flatMap((node, index) =>
    Object.entries(node.content).flatMap(([variant, content]) =>
      content.rid === undefined
        ? []
        : [
            {
              path: ["nodes", index, "content", variant, "rid"],
              message: UNWRITTEN_FIELD_MESSAGE,
            },
          ],
    ),
  );

const STORED_EMBEDDING_LENGTH = 1536;

const findContentEmbeddingIssues = (data: CrossAppUpsertData): UpsertIssue[] =>
  (data.nodes ?? []).flatMap((node, index) =>
    Object.entries(node.content).flatMap(([variant, { embedding }]) => {
      if (embedding === undefined) return [];
      const path = ["nodes", index, "content", variant, "embedding"];
      if (
        (embedding.embedding ?? DEFAULT_EMBEDDING_NAME) !==
        DEFAULT_EMBEDDING_NAME
      )
        return [
          {
            path: [...path, "embedding"],
            message: `The database stores only ${DEFAULT_EMBEDDING_NAME} embeddings`,
          },
        ];
      return embedding.value.length === STORED_EMBEDDING_LENGTH
        ? []
        : [
            {
              path: [...path, "value"],
              message: `The database stores only embeddings of ${STORED_EMBEDDING_LENGTH} values`,
            },
          ];
    }),
  );

// upsert_concepts stores a node or relation whose RID type names no concept with
// a NULL schema_id and no error, and the schema check looks up local ids only, so
// a RID type is refused until a caller needs one.
const findRidTypeIssues = (data: CrossAppUpsertData): UpsertIssue[] =>
  [
    ...(data.nodes ?? []).map((node, index) => ({
      path: ["nodes", index, "nodeType"],
      type: node.nodeType,
    })),
    ...(data.relations ?? []).map((relation, index) => ({
      path: ["relations", index, "relationType"],
      type: relation.relationType,
    })),
  ].flatMap(({ path, type }) =>
    isRid(type)
      ? [{ path, message: "This route does not take a RID type yet" }]
      : [],
  );

type ParseResult =
  | { success: true; data: CrossAppUpsertData }
  | { success: false; issues: UpsertIssue[] };

const refuse = (issues: UpsertIssue[]): ParseResult => ({
  success: false,
  issues,
});

export const parseUpsertData = ({
  body,
  spaceUrl,
}: {
  body: unknown;
  spaceUrl: string;
}): ParseResult => {
  let result: ReturnType<typeof crossAppUpsertDataValidator.safeParse>;
  try {
    result = crossAppUpsertDataValidator.safeParse(body);
  } catch (error) {
    // Zod recurses once per nesting level of `metadata` and throws near 2,000
    // levels instead of returning a failure.
    if (error instanceof RangeError)
      return refuse([{ path: [], message: "The body is nested too deeply" }]);
    throw error;
  }
  if (!result.success)
    return refuse(result.error.issues.flatMap(toUpsertIssues));
  const issues = [
    ...findItemIssues({ data: result.data, spaceUrl }),
    ...findContentScaleIssues(result.data),
    ...findContentRidIssues(result.data),
    ...findContentEmbeddingIssues(result.data),
    ...findRidTypeIssues(result.data),
  ];
  if (issues.length > 0) return refuse(issues);
  return { success: true, data: result.data };
};

// upsert_concepts stores a node or relation whose schema is unknown with a NULL
// schema_id and no error. A triple naming its relation type takes that type's
// label and complement, so it must be in the body or this space, not a RID.
export const schemaReferences = (data: CrossAppUpsertData): LocalId[] => {
  const relationTypeIds = new Set(
    (data.relationTypeSchemas ?? []).map((s) => s.localId),
  );
  const schemaIds = new Set([
    ...relationTypeIds,
    ...(data.nodeSchemas ?? []).map((s) => s.localId),
    ...(data.relationTripleSchemas ?? []).map((s) => s.localId),
  ]);
  const references = [
    ...(data.nodeSchemas ?? []).flatMap((s) =>
      Object.values(s.slotDefinitions ?? {}),
    ),
    ...(data.relationTripleSchemas ?? []).flatMap((s) => [
      s.sourceType,
      s.destinationType,
    ]),
    ...(data.nodes ?? []).map((n) => n.nodeType),
    ...(data.relations ?? []).map((r) => r.relationType),
  ].filter(
    (id): id is LocalId => id !== undefined && !isRid(id) && !schemaIds.has(id),
  );
  const relationTypes = (data.relationTripleSchemas ?? []).flatMap((s) =>
    s.relation === undefined || relationTypeIds.has(s.relation)
      ? []
      : [s.relation],
  );
  return [...new Set([...references, ...relationTypes])];
};

const relationLabelsById = ({
  data,
  storedSchemas,
}: {
  data: CrossAppUpsertData;
  storedSchemas: StoredSchema[];
}): Map<LocalId, RelationLabels> =>
  new Map([
    ...storedSchemas.flatMap(({ source_local_id, literal_content }) => {
      const { label, complement } = literal_content as Record<string, Json>;
      return source_local_id !== null &&
        typeof label === "string" &&
        typeof complement === "string"
        ? [[source_local_id, { label, complement }] as const]
        : [];
    }),
    ...(data.relationTypeSchemas ?? []).map((s) => [s.localId, s] as const),
  ]);

export const findMissingSchemas = ({
  data,
  storedSchemas,
}: {
  data: CrossAppUpsertData;
  storedSchemas: StoredSchema[];
}): LocalId[] => {
  const storedIds = new Set(storedSchemas.map((s) => s.source_local_id));
  const relationLabels = relationLabelsById({ data, storedSchemas });
  const tripleRelations = new Set(
    (data.relationTripleSchemas ?? []).map((s) => s.relation),
  );
  return schemaReferences(data).filter((id) =>
    tripleRelations.has(id) ? !relationLabels.has(id) : !storedIds.has(id),
  );
};

export const findSchemaKindIssues = ({
  data,
  storedSchemas,
}: {
  data: CrossAppUpsertData;
  storedSchemas: StoredSchema[];
}): UpsertIssue[] => {
  const isRelationSchemaById = new Map<LocalId, boolean>([
    ...storedSchemas.flatMap((schema) =>
      schema.source_local_id === null
        ? []
        : [[schema.source_local_id, schema.is_relation] as const],
    ),
    ...(data.nodeSchemas ?? []).map((s) => [s.localId, false] as const),
    ...(data.relationTypeSchemas ?? []).map((s) => [s.localId, true] as const),
    ...(data.relationTripleSchemas ?? []).map(
      (s) => [s.localId, true] as const,
    ),
  ]);
  return [
    ...(data.nodes ?? []).flatMap((node, index) =>
      isRelationSchemaById.get(node.nodeType) === true
        ? [
            {
              path: ["nodes", index, "nodeType"],
              message: "A node's type can't be a relation schema",
            },
          ]
        : [],
    ),
    ...(data.relations ?? []).flatMap((relation, index) =>
      isRelationSchemaById.get(relation.relationType) === false
        ? [
            {
              path: ["relations", index, "relationType"],
              message: "A relation's type can't be a node schema",
            },
          ]
        : [],
    ),
    ...(data.relationTripleSchemas ?? []).flatMap((schema, index) =>
      schema.relation !== undefined &&
      isRelationSchemaById.get(schema.relation) === false
        ? [
            {
              path: ["relationTripleSchemas", index, "relation"],
              message: "A triple's relation can't be a node schema",
            },
          ]
        : [],
    ),
  ];
};

const relatedConcepts = (concept: LocalConceptDataInput): string[] =>
  [
    ...(Object.values(
      concept.local_reference_content ?? {},
    ).flat() as unknown[]),
    concept.schema_represented_by_local_id,
  ].filter((id): id is string => typeof id === "string");

// upsert_concepts resolves a reference only to a row already written. Local ids
// are caller input and may be "constructor", so they key a Map, not an object.
// The walk keeps its own stack: a chain of thousands of references would overflow
// the call stack.
const orderByDependency = (entries: UpsertEntry[]): UpsertEntry[] => {
  const byId = new Map(entries.map((e) => [e.localId, e]));
  const processed = new Set<string>();
  const ordered: UpsertEntry[] = [];
  const enter = (entry: UpsertEntry) => {
    processed.add(entry.localId);
    return { entry, pending: [...entry.references].reverse() };
  };
  for (const root of entries) {
    if (processed.has(root.localId)) continue;
    const stack = [enter(root)];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const id = top.pending.pop();
      if (id === undefined) {
        ordered.push(top.entry);
        stack.pop();
        continue;
      }
      const related = byId.get(id);
      if (related !== undefined && !processed.has(id))
        stack.push(enter(related));
    }
  }
  return ordered;
};

export const toOrderedEntries = ({
  data,
  storedSchemas,
  spaceUrl,
}: {
  data: CrossAppUpsertData;
  storedSchemas: StoredSchema[];
  spaceUrl: string;
}): UpsertEntry[] => {
  const relationLabels = relationLabelsById({ data, storedSchemas });
  const converters: {
    [K in UpsertKind]: (item: ItemOf<K>) => LocalConceptDataInput;
  } = {
    nodeSchemas: crossAppNodeSchemaToDbConcept,
    relationTypeSchemas: crossAppRelationTypeSchemaToDbConcept,
    relationTripleSchemas: (triple) => {
      const concept = crossAppRelationTripleSchemaToDbConcept(
        triple,
        triple.relation === undefined
          ? undefined
          : relationLabels.get(triple.relation),
      );
      if (concept === undefined)
        throw new Error(`No relation type found for triple ${triple.localId}`);
      return concept;
    },
    nodes: crossAppNodeToDbConcept,
    relations: crossAppRelationToDbConcept,
  };
  // A reference written as a RID in this space names the same row as its local
  // id, so it is listed by that local id.
  const toLocalId = (reference: string): string => {
    const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(reference);
    return spaceUri === spaceUrl ? sourceLocalId : reference;
  };
  const toEntries = <K extends UpsertKind>(kind: K): UpsertEntry[] =>
    (data[kind] ?? []).map((item) => {
      const concept = converters[kind](item);
      return {
        localId: item.localId,
        kind,
        concept,
        references: relatedConcepts(concept).map(toLocalId),
      };
    });
  return orderByDependency(UPSERT_KINDS.flatMap((kind) => toEntries(kind)));
};

// upsert_concepts returns one id per input row, in input order: -1 for any
// unique violation, such as a name or a Content clash, and -2 for any other error.
export const mapUpsertResults = ({
  entries,
  ids,
}: {
  entries: UpsertEntry[];
  ids: number[];
}): UpsertResults => {
  const upserted: [LocalId, number][] = [];
  const failed: UpsertFailure[] = [];
  entries.forEach(({ localId, kind }, index) => {
    const id = ids[index];
    if (id !== undefined && id >= 0) upserted.push([localId, id]);
    else
      failed.push({
        localId,
        kind,
        reason: id === -1 ? "unique_conflict" : "error",
      });
  });
  return { upserted: Object.fromEntries(upserted), failed };
};

const toBatches = (entries: UpsertEntry[]): UpsertEntry[][] => {
  const levels = new Map<string, number>();
  const schemaBatches: UpsertEntry[][] = [];
  const instances: UpsertEntry[] = [];
  for (const entry of entries) {
    if (!entry.concept.is_schema) {
      instances.push(entry);
      continue;
    }
    const level = entry.references.reduce(
      (above, id) => Math.max(above, (levels.get(id) ?? -1) + 1),
      0,
    );
    levels.set(entry.localId, level);
    (schemaBatches[level] ??= []).push(entry);
  }
  return [...schemaBatches, instances].filter((batch) => batch.length > 0);
};

type UpsertResponse<Data> =
  | { data: Data; error: null }
  | { data: null; error: PostgrestError };

export const upsertEntries = async ({
  entries,
  upsert,
}: {
  entries: UpsertEntry[];
  upsert: (
    concepts: LocalConceptDataInput[],
  ) => PromiseLike<UpsertResponse<number[]>>;
}): Promise<UpsertResponse<UpsertResults>> => {
  const blocked = new Set<string>();
  const upserted: [LocalId, number][] = [];
  const failed: UpsertFailure[] = [];
  for (const batch of toBatches(entries)) {
    const sent: UpsertEntry[] = [];
    for (const entry of batch) {
      if (!entry.references.some((id) => blocked.has(id))) {
        sent.push(entry);
        continue;
      }
      blocked.add(entry.localId);
      failed.push({
        localId: entry.localId,
        kind: entry.kind,
        reason: "dependency_failed",
      });
    }
    if (sent.length === 0) continue;
    const response = await upsert(sent.map((entry) => entry.concept));
    if (response.data === null) return { data: null, error: response.error };
    const results = mapUpsertResults({ entries: sent, ids: response.data });
    for (const pair of Object.entries(results.upserted)) upserted.push(pair);
    for (const failure of results.failed) {
      failed.push(failure);
      blocked.add(failure.localId);
    }
  }
  return {
    data: { upserted: Object.fromEntries(upserted), failed },
    error: null,
  };
};
