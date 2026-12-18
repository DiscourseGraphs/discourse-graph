import type { Tables, Enums, Json } from "@repo/database/dbTypes";
import type { ColumnRow } from "@repo/database/inputTypes";
import { convert, MIMETYPES, type DocType } from "~/utils/conversion/convert";
import type { ConceptAddresses } from "~/utils/conversion/nodeLookup";

type Concept = ColumnRow<"Concept">;
type Content = Tables<"Content">;
type PlatformAccount = Tables<"PlatformAccount">;
type Platform = Enums<"Platform">;

// This is a temporary hack
export const KnownClassEntities: Record<string, string[]> = {
  Claim: ["dgc:Claim", "mira:Claim"],
  Evidence: ["dgc:Evidence", "mira:Evidence"],
  Question: ["dgc:Question", "mira:Question"],
  SourceDocument: ["dgc:SourceDocument"],
  Request: ["mira:Request"],
  Protocol: ["mira:Protocol"],
};
export const KnownRelationEntities: Record<string, string[]> = {
  describesActivity: ["dgc:describesActivity", "mira:describesActivity"],
  observationStatement: [
    "dgc:observationStatement",
    "mira:observationStatement",
  ],
  observationOriginActivity: [
    "dgc:observationOriginActivity",
    "mira:observationOriginActivity",
  ],
  observationBase: ["dgc:observationBase", "mira:observationBase"],
  sourceDocument: ["dgc:sourceDocument", "mira:sourceDocument"],
  opposes: ["dgc:opposes", "mira:opposes"],
  opposedBy: ["dgc:opposedBy", "mira:opposedBy"],
  supports: ["dgc:supports", "mira:supports"],
  supportedBy: ["dgc:supportedBy", "mira:supportedBy"],
  informs: ["dgc:addresses", "mira:addresses"], // Obsidian synonym
  informedBy: ["dgc:addressedBy", "mira:addressedBy"],
  addresses: ["dgc:addresses", "mira:addresses"],
  addressedBy: ["dgc:addressedBy", "mira:addressedBy"],
  follows: ["mira:follows"],
  grounds: ["mira:grounds"],
  is_grounded_in: ["mira:is_grounded_in"],
  request_for: ["mira:request_for"],
  request_target: ["mira:request_target"],
};

// Slots of a node that name another node, such as an Evidence node's source.
// Each is a term of the JSON-LD context.
const NODE_SLOTS = ["sourceDocument"] as const;
export type NodeSlot = (typeof NODE_SLOTS)[number];

// The concepts a node's slots name, by slot.
export const nodeSlots = (
  concept: Concept,
): Partial<Record<NodeSlot, number>> => {
  if (concept.is_relation || concept.is_schema) return {};
  const referenceContent = isJsonObject(concept.reference_content ?? null)
    ? (concept.reference_content as Record<string, Json>)
    : {};
  const slots: Partial<Record<NodeSlot, number>> = {};
  for (const slot of NODE_SLOTS) {
    const value = referenceContent[slot];
    if (typeof value === "number") slots[slot] = value;
  }
  return slots;
};

export const KnownSchemaEntities: Record<string, string[]> = {
  ...KnownClassEntities,
  ...KnownRelationEntities,
};

export const conceptName = (
  concept: Concept,
  schema: Concept | undefined,
): string => {
  if (concept.is_schema) {
    if (!concept.is_relation)
      return "https://discoursegraphs.com/schema/dg_base#NodeSchema";
    const ref = (concept.reference_content || {}) as Record<
      string,
      number | number[]
    >;
    if (ref["source"])
      return "https://discoursegraphs.com/schema/dg_base#RelationDefSchema";
    return "https://discoursegraphs.com/schema/dg_base#AbstractRelationDefSchema";
  }
  const name = schema?.name;
  if (!name) return "document"; // really an error here
  const entities = KnownSchemaEntities[name];
  if (!entities) return name;
  return entities[0]!;
};

// The property that links a node's address to its RID is not settled
// (owl:sameAs, dct:identifier, or one of our own); change it only here.
export const ridLink = (rid: string): Record<string, string> => ({
  sameAs: rid,
});

export const schemaLabel = (concept: Concept): string => {
  const literal = concept.literal_content;
  if (literal && typeof literal === "object" && !Array.isArray(literal)) {
    const label = literal.label;
    if (typeof label === "string" && label.length > 0) return label;
  }
  return concept.name;
};

const isJsonObject = (value: Json): value is Record<string, Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const asJsonLD = ({
  platform,
  concept,
  addresses,
  title,
  schema,
  content,
  bodyUrl,
  author,
  targetFormat,
  containerIri,
}: {
  platform: Platform;
  concept: Concept;
  addresses: ConceptAddresses;
  title?: Content;
  schema?: Concept;
  content?: Content;
  // The raw body text, which names the node's content.
  bodyUrl?: string;
  author?: PlatformAccount;
  targetFormat?: DocType;
  // The space holding the node; set for the node a document is about.
  containerIri?: string;
}): Record<string, Json> => {
  targetFormat ??= "html";
  if (MIMETYPES[targetFormat] === undefined) {
    targetFormat = "html";
  }
  const ref = addresses.iriOf;
  const ownIri = ref(concept.id);
  if (!ownIri) throw new Error(`Concept ${concept.id} has no address`);
  const referenceContent = isJsonObject(concept.reference_content ?? null)
    ? (concept.reference_content as Record<string, Json>)
    : {};

  const types: Json[] = [];
  if (concept.schema_id) {
    const schemaIri = ref(concept.schema_id);
    if (schemaIri) types.push(schemaIri);
  } else if (concept.is_relation) {
    types.push(
      referenceContent.source !== undefined
        ? "RelationDef"
        : "AbstractRelationDef",
    );
  } else {
    types.push("NodeSchema");
  }

  let extraData: Record<string, Json> = {};
  if (
    schema &&
    schema.arity > 0 &&
    isJsonObject(schema.literal_content ?? null) &&
    Array.isArray((schema.literal_content as Record<string, Json>).roles)
  ) {
    const roles = (schema.literal_content as Record<string, Json>)
      .roles as Json[];
    for (const role of roles) {
      if (typeof role !== "string") continue;
      const value = referenceContent[role];
      if (typeof value !== "number") continue;
      const roleIri = ref(value);
      if (roleIri) extraData[role] = roleIri;
    }
  }
  for (const [slot, conceptId] of Object.entries(nodeSlots(concept))) {
    const slotIri = ref(conceptId);
    if (slotIri) extraData[slot] = slotIri;
  }
  if (schema !== undefined) {
    types.push(...(KnownSchemaEntities[schema.name] ?? []));
  } else if (concept.is_schema) {
    const subClasses: Json[] = [];
    subClasses.push(...(KnownSchemaEntities[concept.name] ?? []));
    if (concept.is_relation) {
      const abstractRelationType = referenceContent.relation_type;
      if (typeof abstractRelationType === "number") {
        const abstractIri = ref(abstractRelationType);
        if (abstractIri) subClasses.push(abstractIri);
      } else {
        // Explicit punning
        subClasses.push("dgb:RelationInstance", {
          "@type": "owl:Restriction",
          onProperty: "rdf:predicate",
          hasValue: ownIri,
        });
      }
    }
    if (subClasses.length > 1) extraData["subClassOf"] = subClasses;
    else if (subClasses.length === 1) extraData["subClassOf"] = subClasses[0]!;
  }

  if (concept.is_schema) {
    extraData["label"] = schemaLabel(concept);
  } else {
    const titleText = title?.text ?? concept.name;
    if (titleText) extraData["title"] = titleText;
  }
  if (content && bodyUrl) {
    const source: DocType = platform === "Obsidian" ? "obsidian" : "markdown";
    // punt roam-json
    extraData["description"] = {
      "@id": bodyUrl,
      format: MIMETYPES[targetFormat],
      content: convert(content.text, source, targetFormat),
    };
  }

  if (author) {
    extraData.creator = {
      // TODO: ensure it's a URL
      "@id": author.account_local_id,
      "@type": "UserAccount",
      name: author.name,
    };
  }
  if (
    isJsonObject(concept.literal_content ?? null) &&
    isJsonObject(
      (concept.literal_content as Record<string, Json>).extra ?? null,
    )
  )
    extraData = {
      ...extraData,
      ...((concept.literal_content as Record<string, Json>).extra as Record<
        string,
        Json
      >),
    };
  let lastModified = concept.last_modified;
  if (content && content.last_modified > lastModified)
    lastModified = content.last_modified;
  if (title && title.last_modified > lastModified)
    lastModified = title.last_modified;
  const rid = addresses.ridOf(concept.id);
  const page = addresses.pageOf(concept.id);
  const nodeData: Record<string, Json> = {
    "@id": ownIri,
    "@type": types.length === 1 ? types[0]! : types,
    ...(rid ? ridLink(rid) : {}),
    ...(page ? { page } : {}),
    ...(containerIri ? { has_container: containerIri } : {}),
    modified: lastModified + "Z",
    created: concept.created + "Z",
    ...extraData,
  };
  return nodeData;
};

export const contextUrl = (origin: string): string =>
  `${origin}/schema/context.jsonld`;

export const wrapJsonLd = ({
  json,
  origin,
  documentUrl,
}: {
  json: Json[] | Record<string, Json>;
  origin: string;
  // Names the document when it holds several nodes.
  documentUrl?: string;
}): Record<string, Json> => {
  if (Array.isArray(json)) {
    return {
      "@context": contextUrl(origin),
      ...(documentUrl ? { "@id": documentUrl } : {}),
      "@graph": json,
    };
  }
  return { "@context": contextUrl(origin), ...json };
};
