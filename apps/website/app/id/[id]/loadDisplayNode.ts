import { cache } from "react";
import { requestOrigin } from "~/utils/requestOrigin";
import {
  fetchConceptsByIds,
  fetchInstances,
} from "~/utils/conversion/conceptQueries";
import type { PostgrestMaybeSingleResponse } from "@supabase/supabase-js";
import type { Json, Tables } from "@repo/database/dbTypes";
import type { ColumnRow } from "@repo/database/inputTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import {
  canListSpace,
  createPublicClient,
  visitorClient,
} from "~/utils/supabase/public";
import {
  asJsonLD,
  nodeSlots,
  schemaLabel,
  wrapJsonLd,
} from "~/utils/conversion/jsonld";
import {
  fetchNodeTitles,
  findNode,
  withLinkedPageRefs,
  loadConceptAddresses,
  type ConceptAddresses,
} from "~/utils/conversion/nodeLookup";
import {
  nodeContentUrl,
  nodeDataUrl,
  nodePath,
  spaceIri,
  spacePath,
} from "~/utils/conversion/nodeAddress";

type Concept = ColumnRow<"Concept">;
type Content = Tables<"Content">;
type PlatformAccount = Tables<"PlatformAccount">;

export type LinkedNode = {
  title: string;
  typeLabel?: string;
  href?: string;
  // Set only when the node lives in another space than the page's, and the
  // visitor may list that space.
  otherSpace?: { id: number; name: string; platform: string; href: string };
};

export type RelatedNode = LinkedNode & {
  // The relation's own page.
  relationHref?: string;
};

export type RelationGroup = {
  label: string;
  nodes: RelatedNode[];
};

export type RelationInstance = {
  href?: string;
  source?: LinkedNode;
  destination?: LinkedNode;
};

export type DisplayKind = "node" | "relation" | "nodeType" | "relationType";

export type DisplayNode = {
  kind: DisplayKind;
  // False when only signed-in readers with access can see the node, so a link
  // to it will not work for others.
  isPublic: boolean;
  title: string;
  typeLabel?: string;
  typeHref?: string;
  // The `full` content rows, rendered by `NodeBody`.
  body: Pick<Content, "content_type" | "text">[];
  authorName?: string;
  created: string;
  modified: string;
  rid: string;
  spaceName: string;
  // Set only when the visitor may list the space.
  spaceHref?: string;
  // Where published images are recorded (`FileReference`).
  spaceId: number;
  localId: string;
  pageUrl: string;
  dataUrl: string;
  bodyUrl: string;
  relationGroups: RelationGroup[];
  // For an Evidence node or the like: the source it cites, when visible.
  sourceDocument?: LinkedNode;
  // For a relation shown on its own: what it links.
  endpoints?: { label: string; source?: LinkedNode; destination?: LinkedNode };
  // For a relation type: the label read in the other direction.
  complement?: string;
  // For a node type: its visible nodes, when the visitor may list the space.
  instances?: LinkedNode[];
  // For a relation type: its visible relations, when the visitor may list
  // the space.
  relationInstances?: RelationInstance[];
  jsonLd: Record<string, Json>;
};

const asObject = (value: Json | null): Record<string, Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {};

const relationLabels = (
  relationType: Concept | undefined,
): { label: string; complement: string } => {
  const literal = asObject(relationType?.literal_content ?? null);
  const label =
    typeof literal.label === "string"
      ? literal.label
      : (relationType?.name ?? "related to");
  const complement =
    typeof literal.complement === "string"
      ? literal.complement
      : `${label} (reverse)`;
  return { label, complement };
};

const roleTarget = (relation: Concept, role: string): number | undefined => {
  const value = asObject(relation.reference_content ?? null)[role];
  return typeof value === "number" ? value : undefined;
};

const displayKind = (concept: Concept): DisplayKind => {
  if (concept.is_schema)
    return concept.is_relation ? "relationType" : "nodeType";
  return concept.is_relation ? "relation" : "node";
};

const fetchRelations = async (
  supabase: DGSupabaseClient,
  concept: Concept,
): Promise<Concept[]> => {
  if (concept.is_schema) return [];
  const response = (await supabase
    .from("Concept")
    .select("relations:concept_in_relations!inner(*)")
    .eq("id", concept.id)
    .maybeSingle()) as PostgrestMaybeSingleResponse<{ relations: Concept[] }>;
  if (response.error) throw new Error(response.error.message);
  return (response.data?.relations ?? []).filter((r) => !r.is_schema);
};

const fetchAuthor = async (
  supabase: DGSupabaseClient,
  authorId: number | null,
): Promise<PlatformAccount | undefined> => {
  if (!authorId) return undefined;
  const response = await supabase
    .from("PlatformAccount")
    .select()
    .eq("id", authorId)
    .maybeSingle();
  // Anonymous readers may not see accounts; the page is shown without them.
  return response.data ?? undefined;
};

const linkedNode = ({
  conceptId,
  homeSpaceId,
  concepts,
  titles,
  addresses,
}: {
  conceptId: number;
  homeSpaceId: number;
  concepts: Record<number, Concept>;
  titles: Map<number, string>;
  addresses: ConceptAddresses;
}): LinkedNode | undefined => {
  const concept = concepts[conceptId];
  if (!concept) return undefined;
  const schema = concept.schema_id ? concepts[concept.schema_id] : undefined;
  const rid = addresses.ridOf(conceptId);
  const space = addresses.spaceOf(conceptId);
  return {
    title: concept.is_schema
      ? schemaLabel(concept)
      : (titles.get(conceptId) ?? concept.name),
    typeLabel: schema && schemaLabel(schema),
    href: rid && nodePath(rid),
    otherSpace:
      space && space.id !== homeSpaceId
        ? {
            id: space.id,
            name: space.name,
            platform: space.platform,
            href: spacePath(space.url),
          }
        : undefined,
  };
};

const groupRelations = ({
  concept,
  relations,
  concepts,
  titles,
  addresses,
}: {
  concept: Concept;
  relations: Concept[];
  concepts: Record<number, Concept>;
  titles: Map<number, string>;
  addresses: ConceptAddresses;
}): RelationGroup[] => {
  const groups = new Map<string, RelatedNode[]>();
  for (const relation of relations) {
    const relationType = relation.schema_id
      ? concepts[relation.schema_id]
      : undefined;
    const { label, complement } = relationLabels(relationType);
    const isSource = roleTarget(relation, "source") === concept.id;
    const otherId = roleTarget(relation, isSource ? "destination" : "source");
    if (otherId === undefined) continue;
    const other = linkedNode({
      conceptId: otherId,
      homeSpaceId: concept.space_id,
      concepts,
      titles,
      addresses,
    });
    if (!other) continue;
    const groupLabel = isSource ? label : complement;
    const relationRid = addresses.ridOf(relation.id);
    const related: RelatedNode = {
      ...other,
      relationHref: relationRid && nodePath(relationRid),
    };
    groups.set(groupLabel, [...(groups.get(groupLabel) ?? []), related]);
  }
  return [...groups.entries()]
    .map(([label, nodes]) => ({ label, nodes }))
    .sort((a, b) => a.label.localeCompare(b.label));
};

// What a relation links, or which node types a relation type links.
// Undefined when neither end is set or visible.
const relationEndpoints = ({
  concept,
  homeSpaceId,
  label,
  concepts,
  titles,
  addresses,
}: {
  concept: Concept;
  homeSpaceId: number;
  label: string;
  concepts: Record<number, Concept>;
  titles: Map<number, string>;
  addresses: ConceptAddresses;
}): DisplayNode["endpoints"] => {
  if (!concept.is_relation) return undefined;
  const endOf = (role: string): LinkedNode | undefined => {
    const conceptId = roleTarget(concept, role);
    return conceptId === undefined
      ? undefined
      : linkedNode({
          conceptId,
          homeSpaceId,
          concepts,
          titles,
          addresses,
        });
  };
  const source = endOf("source");
  const destination = endOf("destination");
  if (!source && !destination) return undefined;
  return { label, source, destination };
};

// The spaces the visitor may list, among those the page links to.
const listableSpaces = async (
  node: DisplayNode,
  homeSpaceId: number,
): Promise<Set<number>> => {
  const linked = [
    ...node.relationGroups.flatMap((group) => group.nodes),
    node.endpoints?.source,
    node.endpoints?.destination,
    node.sourceDocument,
    ...(node.instances ?? []),
    ...(node.relationInstances ?? []).flatMap((r) => [r.source, r.destination]),
  ];
  const spaceIds = new Set([
    homeSpaceId,
    ...linked.flatMap((n) => (n?.otherSpace ? [n.otherSpace.id] : [])),
  ]);
  const supabase = await visitorClient();
  const listable = await Promise.all(
    [...spaceIds].map(async (spaceId) =>
      (await canListSpace({ supabase, spaceId })) ? [spaceId] : [],
    ),
  );
  return new Set(listable.flat());
};

// A space link leads to a list of the space's nodes, so it shows only to
// visitors who may list that space.
const withListableSpaceLinks = (
  node: DisplayNode,
  homeSpaceId: number,
  listable: Set<number>,
): DisplayNode => {
  const keep = <Node extends LinkedNode | undefined>(linked: Node): Node =>
    linked?.otherSpace && !listable.has(linked.otherSpace.id)
      ? { ...linked, otherSpace: undefined }
      : linked;
  return {
    ...node,
    spaceHref: listable.has(homeSpaceId) ? node.spaceHref : undefined,
    relationGroups: node.relationGroups.map((group) => ({
      ...group,
      nodes: group.nodes.map(keep),
    })),
    endpoints: node.endpoints && {
      ...node.endpoints,
      source: keep(node.endpoints.source),
      destination: keep(node.endpoints.destination),
    },
    sourceDocument: keep(node.sourceDocument),
    instances: node.instances?.map(keep),
    relationInstances: node.relationInstances?.map((relation) => ({
      ...relation,
      source: keep(relation.source),
      destination: keep(relation.destination),
    })),
  };
};

// Whether an anonymous reader can see the node.
const isPubliclyVisible = async (rid: string): Promise<boolean> =>
  !("failure" in (await findNode({ supabase: createPublicClient(), rid })));

// Returns undefined when the node does not exist or the reader cannot see it.
export const loadDisplayNode = cache(
  async (rid: string): Promise<DisplayNode | undefined> => {
    const supabase = await visitorClient();
    const [found, signedIn] = await Promise.all([
      findNode({ supabase, rid }),
      supabase.auth.getUser().then(({ data }) => data.user !== null),
    ]);
    if ("failure" in found) return undefined;
    const isPublic = signedIn ? await isPubliclyVisible(rid) : true;
    const origin = await requestOrigin();
    const { space, concept, contents } = await withLinkedPageRefs({
      supabase,
      origin,
      found,
    });

    // A type's instances, taken over all types, list the space, so they show
    // only to visitors who may list it.
    const showInstances =
      concept.is_schema &&
      (await canListSpace({ supabase, spaceId: concept.space_id }));
    const [relations, instances] = await Promise.all([
      fetchRelations(supabase, concept),
      showInstances
        ? fetchInstances(supabase, concept.id)
        : Promise.resolve([]),
    ]);
    const endpointIds = [
      ...new Set(
        [concept, ...relations, ...instances]
          .flatMap((c) => c.refs)
          .filter((id) => id !== concept.id),
      ),
    ];
    const endpoints = await fetchConceptsByIds(supabase, endpointIds);
    const schemaIds = [
      ...new Set(
        [concept, ...relations, ...Object.values(endpoints)]
          .map((c) => c.schema_id)
          .filter((id): id is number => id !== null),
      ),
    ];
    const concepts: Record<number, Concept> = {
      ...endpoints,
      ...Object.fromEntries(instances.map((c) => [c.id, c])),
      ...(await fetchConceptsByIds(supabase, schemaIds)),
      [concept.id]: concept,
    };
    const [author, addresses, titles] = await Promise.all([
      fetchAuthor(supabase, concept.author_id),
      loadConceptAddresses({
        supabase,
        origin,
        concepts: [concept, ...relations, ...Object.values(concepts)],
      }),
      fetchNodeTitles({
        supabase,
        concepts: [...Object.values(endpoints), ...instances],
      }),
    ]);
    if ("failure" in addresses)
      throw new Error(addresses.failure.error?.message);

    const schema = concept.schema_id ? concepts[concept.schema_id] : undefined;
    const sourceDocumentId = nodeSlots(concept).sourceDocument;
    const title = contents.find((c) => c.variant === "direct");
    const schemaRid = concept.schema_id
      ? addresses.ridOf(concept.schema_id)
      : undefined;
    const kind = displayKind(concept);
    const { label, complement } = relationLabels(
      kind === "relation" ? schema : concept,
    );
    const relationEnds = relationEndpoints({
      concept,
      homeSpaceId: concept.space_id,
      label,
      concepts,
      titles,
      addresses,
    });

    const display: DisplayNode = {
      kind,
      isPublic,
      title:
        kind === "relation" && relationEnds
          ? [relationEnds.source?.title, label, relationEnds.destination?.title]
              .filter((part) => part !== undefined)
              .join(" · ")
          : concept.is_schema
            ? schemaLabel(concept)
            : (title?.text ?? concept.name),
      typeLabel: schema && schemaLabel(schema),
      typeHref: schemaRid && nodePath(schemaRid),
      body: contents.filter((c) => c.variant === "full"),
      authorName: author?.name ?? undefined,
      created: concept.created,
      modified: concept.last_modified,
      rid,
      spaceName: space.name,
      spaceId: space.id,
      localId: concept.source_local_id ?? "",
      spaceHref: spacePath(space.url),
      pageUrl: `${origin}${nodePath(rid)}`,
      dataUrl: nodeDataUrl({ origin, rid }),
      bodyUrl: nodeContentUrl({ origin, rid }),
      relationGroups: groupRelations({
        concept,
        relations,
        concepts,
        titles,
        addresses,
      }),
      endpoints: relationEnds,
      sourceDocument: sourceDocumentId
        ? linkedNode({
            conceptId: sourceDocumentId,
            homeSpaceId: concept.space_id,
            concepts,
            titles,
            addresses,
          })
        : undefined,
      complement: kind === "relationType" ? complement : undefined,
      instances:
        kind === "nodeType"
          ? instances
              .map((c) =>
                linkedNode({
                  conceptId: c.id,
                  homeSpaceId: concept.space_id,
                  concepts,
                  titles,
                  addresses,
                }),
              )
              .filter((n): n is LinkedNode => n !== undefined)
              // The page is the type, so each node's type badge is redundant.
              .map((n) => ({ ...n, typeLabel: undefined }))
              .sort((a, b) => a.title.localeCompare(b.title))
          : undefined,
      relationInstances:
        kind === "relationType"
          ? instances.map((relation) => {
              const ends = relationEndpoints({
                concept: relation,
                homeSpaceId: concept.space_id,
                label,
                concepts,
                titles,
                addresses,
              });
              const relationRid = addresses.ridOf(relation.id);
              return {
                href: relationRid && nodePath(relationRid),
                source: ends?.source,
                destination: ends?.destination,
              };
            })
          : undefined,
      jsonLd: wrapJsonLd({
        origin,
        json: asJsonLD({
          platform: space.platform,
          concept,
          addresses,
          title,
          schema,
          author,
          containerIri: spaceIri({ origin, spaceUrl: space.url }),
        }),
      }),
    };
    return withListableSpaceLinks(
      display,
      space.id,
      await listableSpaces(display, space.id),
    );
  },
);
