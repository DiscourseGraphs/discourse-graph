import {
  CrossAppEmbedding,
  InlineCrossAppContent,
  CrossAppNode,
  CrossAppNodeSchema,
  CrossAppRelationTypeSchema,
  CrossAppRelationTripleSchema,
  CrossAppRelation,
} from "../crossAppContracts";
import { LocalContentDataInput, LocalConceptDataInput } from "../inputTypes";
import { ridToSpaceUriAndLocalId } from "./rid";
import { Enums, CompositeTypes } from "../dbTypes";

type InlineEmbeddingInput = CompositeTypes<"inline_embedding_input">;

const crossAppEmbeddingToDbEmbedding = (
  embedding: CrossAppEmbedding | undefined,
): InlineEmbeddingInput | undefined =>
  embedding === undefined
    ? undefined
    : {
        vector: embedding.value,
        model: embedding.embedding || "openai_text_embedding_3_small_1536",
      };

const filterUndefined = <T extends Record<string, unknown>>(data: T): T => {
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== undefined),
  ) as T;
};

const filterUndefinedArray = <T>(data: (T | undefined)[]): T[] =>
  data.filter((v) => v !== undefined);

const inlineCrossAppContentToDbContent = (
  content: InlineCrossAppContent | undefined,
  variant: Enums<"ContentVariant">,
): LocalContentDataInput | undefined => {
  if (content === undefined) return undefined;
  return filterUndefined<LocalContentDataInput>({
    source_local_id: content.localId,
    text: content.value,
    scale: content.scale || "document",
    content_type: content.contentType || "text/plain",
    variant,
    created: content.createdAt?.toISOString(),
    last_modified: content.modifiedAt?.toISOString(),
    author_local_id: content.authorId,
    embedding_inline: crossAppEmbeddingToDbEmbedding(content.embedding),
  });
};

const CONTENT_KEY_BY_VARIANT = {
  direct: "direct",
  direct_and_description: "directAndDescription",
  full: "full",
} as const;

export const crossAppNodeToDbContent = (
  node: CrossAppNode | undefined,
  variant: keyof typeof CONTENT_KEY_BY_VARIANT,
): LocalContentDataInput | undefined => {
  if (node === undefined) return undefined;
  const content = node.content[CONTENT_KEY_BY_VARIANT[variant]];
  if (content === undefined) return undefined;
  return inlineCrossAppContentToDbContent(
    {
      ...content,
      createdAt: content.createdAt || node.createdAt,
      modifiedAt: content.modifiedAt || node.modifiedAt,
      authorId: content.authorId || node.authorId,
    },
    variant,
  );
};

export const crossAppNodeToDbConcept = (
  node: CrossAppNode,
): LocalConceptDataInput => {
  const spaceUri = node.rid
    ? ridToSpaceUriAndLocalId(node.rid).spaceUri
    : undefined;
  return filterUndefined<LocalConceptDataInput>({
    space_url: spaceUri,
    source_local_id: node.localId,
    name: node.content.direct.value,
    author_local_id: node.authorId,
    schema_represented_by_local_id: node.nodeType,
    literal_content: filterUndefined({
      core_title: node.coreTitle,
      source_data: node.sourceData,
    }),
    contents_inline: filterUndefinedArray([
      crossAppNodeToDbContent(node, "direct"),
      crossAppNodeToDbContent(node, "direct_and_description"),
      crossAppNodeToDbContent(node, "full"),
    ]),
    created: node.createdAt?.toISOString(),
    last_modified: node.modifiedAt?.toISOString(),
    local_reference_content: node.slots,
  });
};

export const crossAppNodeSchemaToDbConcept = (
  node: CrossAppNodeSchema,
): LocalConceptDataInput => {
  const slots = Object.keys(node.slotDefinitions ?? {});
  const literalInfo = filterUndefined({
    label: node.label,
    template: node.templateTitle,
    template_content: node.template,
    format: node.format,
    color: node.color,
    roles: slots.length > 0 ? slots : undefined,
    importedFromRid: node.importedFromRid,
  });
  const referenceContent = slots.length ? node.slotDefinitions : undefined;
  const spaceUri = node.rid
    ? ridToSpaceUriAndLocalId(node.rid).spaceUri
    : undefined;
  return filterUndefined<LocalConceptDataInput>({
    space_url: spaceUri,
    source_local_id: node.localId,
    name: node.label,
    author_local_id: node.authorId,
    is_schema: true,
    literal_content:
      Object.keys(literalInfo).length > 0 ? literalInfo : undefined,
    local_reference_content: referenceContent,
    created: node.createdAt?.toISOString(),
    last_modified: node.modifiedAt?.toISOString(),
  });
};

export const crossAppRelationTypeSchemaToDbConcept = (
  node: CrossAppRelationTypeSchema,
): LocalConceptDataInput => {
  const spaceUri = node.rid
    ? ridToSpaceUriAndLocalId(node.rid).spaceUri
    : undefined;
  return filterUndefined<LocalConceptDataInput>({
    space_url: spaceUri,
    source_local_id: node.localId,
    name: node.label,
    author_local_id: node.authorId,
    is_schema: true,
    literal_content: filterUndefined({
      roles: ["source", "destination"],
      label: node.label,
      complement: node.complement,
      color: node.color,
      importedFromRid: node.importedFromRid,
    }),
    created: node.createdAt?.toISOString(),
    last_modified: node.modifiedAt?.toISOString(),
  });
};

export const crossAppRelationTripleSchemaToDbConcept = (
  node: CrossAppRelationTripleSchema,
  // used in Obsidian, not yet in Roam.
  relationType?: CrossAppRelationTypeSchema,
): LocalConceptDataInput | undefined => {
  if (!("label" in node) && relationType === undefined) return undefined;
  const label = "label" in node ? node.label : relationType!.label;
  const complement =
    "complement" in node ? node.complement : relationType!.complement;
  const spaceUri = node.rid
    ? ridToSpaceUriAndLocalId(node.rid).spaceUri
    : undefined;
  return filterUndefined<LocalConceptDataInput>({
    space_url: spaceUri,
    source_local_id: node.localId,
    name: node.localId, // has to be unique within space. Not seen yet.
    author_local_id: node.authorId,
    is_schema: true,
    literal_content: filterUndefined({
      roles: ["source", "destination"],
      label,
      complement,
      importedFromRid: node.importedFromRid,
    }),
    local_reference_content: {
      relation_type: node.relation,
      source: node.sourceType,
      destination: node.destinationType,
    },
    created: node.createdAt?.toISOString(),
    last_modified: node.modifiedAt?.toISOString(),
  });
};

export const crossAppRelationToDbConcept = (
  node: CrossAppRelation,
): LocalConceptDataInput => {
  const spaceUri = node.rid
    ? ridToSpaceUriAndLocalId(node.rid).spaceUri
    : undefined;
  return filterUndefined<LocalConceptDataInput>({
    // use LocalIds... not ideal
    name: `${node.localId}: ${node.source} -${node.relationType}-> ${node.destination}`,
    space_url: spaceUri,
    source_local_id: node.localId,
    author_local_id: node.authorId,
    schema_represented_by_local_id: node.relationType,
    local_reference_content: {
      source: node.source,
      destination: node.destination,
    },
    created: node.createdAt?.toISOString(),
    last_modified: node.modifiedAt?.toISOString(),
  });
};
