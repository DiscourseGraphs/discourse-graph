import type { PostgrestSingleResponse } from "@supabase/supabase-js";
import type { Enums, Tables } from "@repo/database/dbTypes";
import type { ColumnRow } from "@repo/database/inputTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import { ridToSpaceUriAndLocalId } from "@repo/database/lib/rid";
import {
  nodeIri,
  nodePath,
  ridOfConcept,
} from "~/utils/conversion/nodeAddress";
import {
  linkPageRefs,
  linkWikilinks,
  notePathOf,
  pageRefTitles,
  wikilinkTargets,
} from "~/utils/conversion/pageRefs";

type Space = Tables<"Space">;
type Concept = ColumnRow<"Concept">;
type Content = Tables<"Content">;

type Failure = { failure: PostgrestSingleResponse<never> };

export type FoundNode = {
  space: Space;
  rid: string;
  concept: Concept;
  contents: Content[];
};

export type AddressedSpace = {
  id: number;
  url: string;
  name: string;
  platform: Enums<"Platform">;
};

// The public identifiers of concepts that JSON-LD output names, keyed by
// `Concept.id`. A concept the reader cannot see has no entry.
export type ConceptAddresses = {
  iriOf: (conceptId: number) => string | undefined;
  ridOf: (conceptId: number) => string | undefined;
  // The node's web page.
  pageOf: (conceptId: number) => string | undefined;
  spaceOf: (conceptId: number) => AddressedSpace | undefined;
};

// `.in()` filters go in the GET URL, which caps the ids per request.
const ID_BATCH_SIZE = 200;

const asFailure = (response: PostgrestSingleResponse<unknown>): Failure => ({
  failure: asPostgrestFailure(
    response.error?.message ?? "Unknown error",
    response.error?.code ?? "unknown",
    response.status,
  ),
});

const notFound = (what: string): Failure => ({
  failure: asPostgrestFailure(`${what} not found`, "404", 404),
});

const referencedConceptIds = (concepts: Concept[]): number[] => [
  ...new Set(
    concepts.flatMap((c) => [
      c.id,
      ...(c.schema_id === null ? [] : [c.schema_id]),
      ...c.refs,
    ]),
  ),
];

export const loadConceptAddresses = async ({
  supabase,
  origin,
  concepts,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  concepts: Concept[];
}): Promise<ConceptAddresses | Failure> => {
  const ids = referencedConceptIds(concepts);
  const addressRows: {
    id: number;
    space_id: number;
    source_local_id: string | null;
    is_schema: boolean;
  }[] = [];
  for (let start = 0; start < ids.length; start += ID_BATCH_SIZE) {
    const conceptResponse = await supabase
      .from("Concept")
      .select("id, space_id, source_local_id, is_schema")
      .in("id", ids.slice(start, start + ID_BATCH_SIZE));
    if (conceptResponse.error) return asFailure(conceptResponse);
    addressRows.push(...conceptResponse.data);
  }
  const spaceIds = [...new Set(addressRows.map((c) => c.space_id))];
  const spaceResponse = await supabase
    .from("Space")
    .select("id, platform, url, name")
    .in("id", spaceIds);
  if (spaceResponse.error) return asFailure(spaceResponse);
  const spacesById = new Map(spaceResponse.data.map((s) => [s.id, s]));
  const addressed = new Map<number, { rid: string; space: AddressedSpace }>();
  for (const concept of addressRows) {
    const space = spacesById.get(concept.space_id);
    if (!space || !concept.source_local_id) continue;
    addressed.set(concept.id, {
      rid: ridOfConcept({
        spaceUrl: space.url,
        localId: concept.source_local_id,
        isSchema: concept.is_schema,
      }),
      space: {
        id: space.id,
        url: space.url,
        name: space.name,
        platform: space.platform,
      },
    });
  }
  return {
    iriOf: (conceptId) => {
      const entry = addressed.get(conceptId);
      return entry && nodeIri({ origin, rid: entry.rid });
    },
    ridOf: (conceptId) => addressed.get(conceptId)?.rid,
    pageOf: (conceptId) => {
      const entry = addressed.get(conceptId);
      return entry && `${origin}${nodePath(entry.rid)}`;
    },
    spaceOf: (conceptId) => addressed.get(conceptId)?.space,
  };
};

// Private resources are invisible under RLS, so they report as not found.
export const findSpaceByUrl = async ({
  supabase,
  spaceUrl,
}: {
  supabase: DGSupabaseClient;
  spaceUrl: string;
}): Promise<Space | Failure> => {
  const response = await supabase
    .from("Space")
    .select()
    .eq("url", spaceUrl)
    .maybeSingle();
  if (response.error) return asFailure(response);
  return response.data ?? notFound("Space");
};

export const findNode = async ({
  supabase,
  rid,
}: {
  supabase: DGSupabaseClient;
  rid: string;
}): Promise<FoundNode | Failure> => {
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(rid);
  if (!spaceUri || !sourceLocalId) return notFound("Node");
  const space = await findSpaceByUrl({ supabase, spaceUrl: spaceUri });
  if ("failure" in space) return space;
  const [conceptResponse, contentResponse] = await Promise.all([
    supabase
      .from("Concept")
      .select()
      .eq("space_id", space.id)
      .eq("source_local_id", sourceLocalId)
      .maybeSingle(),
    supabase
      .from("Content")
      .select()
      .eq("space_id", space.id)
      .eq("source_local_id", sourceLocalId),
  ]);
  if (conceptResponse.error) return asFailure(conceptResponse);
  if (contentResponse.error) return asFailure(contentResponse);
  if (!conceptResponse.data) return notFound("Node");
  return {
    space,
    rid,
    concept: conceptResponse.data,
    contents: contentResponse.data,
  };
};

// `.in()` filters go in the GET URL, which caps the local ids per request.
const TITLE_BATCH_SIZE = 50;

// The stored titles (`direct` content) of nodes, keyed by `Concept.id`.
// `Concept.name` is not a title on every platform: in Obsidian it is the file path.
export const fetchNodeTitles = async ({
  supabase,
  concepts,
}: {
  supabase: DGSupabaseClient;
  concepts: Concept[];
}): Promise<Map<number, string>> => {
  const conceptIdByKey = new Map(
    concepts
      .filter((c) => !c.is_schema && c.source_local_id)
      .map((c) => [`${c.space_id}/${c.source_local_id}`, c.id]),
  );
  const localIds = [
    ...new Set(
      concepts.map((c) => c.source_local_id).filter((id) => id !== null),
    ),
  ];
  const spaceIds = [...new Set(concepts.map((c) => c.space_id))];
  const titles = new Map<number, string>();
  for (let start = 0; start < localIds.length; start += TITLE_BATCH_SIZE) {
    const response = await supabase
      .from("Content")
      .select("space_id, source_local_id, text")
      .eq("variant", "direct")
      .in("space_id", spaceIds)
      .in("source_local_id", localIds.slice(start, start + TITLE_BATCH_SIZE));
    if (response.error) throw new Error(response.error.message);
    for (const content of response.data) {
      const conceptId = conceptIdByKey.get(
        `${content.space_id}/${content.source_local_id}`,
      );
      if (conceptId !== undefined) titles.set(conceptId, content.text);
    }
  }
  return titles;
};

// Titles can be long, and `.in()` filters go in the GET URL.
const REF_TITLE_BATCH_SIZE = 20;

// The node pages that the titles name in the space, among nodes the reader
// can see, keyed by title.
const nodePagesByTitle = async ({
  supabase,
  origin,
  space,
  titles,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  space: Space;
  titles: string[];
}): Promise<Map<string, string>> => {
  const localIdsByTitle = new Map<string, string>();
  for (let start = 0; start < titles.length; start += REF_TITLE_BATCH_SIZE) {
    const response = await supabase
      .from("Content")
      .select("source_local_id, text")
      .eq("space_id", space.id)
      .eq("variant", "direct")
      .in("text", titles.slice(start, start + REF_TITLE_BATCH_SIZE));
    if (response.error) throw new Error(response.error.message);
    for (const { source_local_id, text } of response.data)
      if (source_local_id) localIdsByTitle.set(text, source_local_id);
  }
  const localIds = [...new Set(localIdsByTitle.values())];
  const isSchemaByLocalId = new Map<string, boolean>();
  for (let start = 0; start < localIds.length; start += TITLE_BATCH_SIZE) {
    const response = await supabase
      .from("Concept")
      .select("source_local_id, is_schema")
      .eq("space_id", space.id)
      .in("source_local_id", localIds.slice(start, start + TITLE_BATCH_SIZE));
    if (response.error) throw new Error(response.error.message);
    for (const { source_local_id, is_schema } of response.data)
      if (source_local_id) isSchemaByLocalId.set(source_local_id, is_schema);
  }
  const pages = new Map<string, string>();
  for (const [title, localId] of localIdsByTitle) {
    const isSchema = isSchemaByLocalId.get(localId);
    if (isSchema === undefined) continue;
    const rid = ridOfConcept({ spaceUrl: space.url, localId, isSchema });
    pages.set(title, `${origin}${nodePath(rid)}`);
  }
  return pages;
};

// PostgREST filter values in double quotes escape `\` and `"`.
const quoted = (value: string): string =>
  `"${value.replace(/[\\"]/g, "\\$&")}"`;

// The node pages that Obsidian wikilink targets name in the space, among nodes
// the reader can see, keyed by target. `Concept.name` is the note's vault path.
const notePagesByTarget = async ({
  supabase,
  origin,
  space,
  targets,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  space: Space;
  targets: string[];
}): Promise<Map<string, string>> => {
  const localIdByPath = new Map<string, string>();
  for (let start = 0; start < targets.length; start += REF_TITLE_BATCH_SIZE) {
    const conditions = targets
      .slice(start, start + REF_TITLE_BATCH_SIZE)
      .flatMap((target) => [
        `name.eq.${quoted(`${target}.md`)}`,
        `name.like.${quoted(`*/${target}.md`)}`,
      ]);
    const response = await supabase
      .from("Concept")
      .select("source_local_id, name")
      .eq("space_id", space.id)
      .eq("is_schema", false)
      .eq("is_relation", false)
      .or(conditions.join(","));
    if (response.error) throw new Error(response.error.message);
    for (const { source_local_id, name } of response.data)
      if (source_local_id) localIdByPath.set(name, source_local_id);
  }
  const paths = [...localIdByPath.keys()];
  const pages = new Map<string, string>();
  for (const target of targets) {
    const path = notePathOf(target, paths);
    const localId = path && localIdByPath.get(path);
    if (!localId) continue;
    const rid = ridOfConcept({ spaceUrl: space.url, localId, isSchema: false });
    pages.set(target, `${origin}${nodePath(rid)}`);
  }
  return pages;
};

// Rewrites the body's references to visible nodes as links to their pages.
const linkReferences = async ({
  supabase,
  origin,
  space,
  text,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  space: Space;
  text: string;
}): Promise<string> => {
  if (space.platform === "Obsidian") {
    const targets = wikilinkTargets(text);
    if (!targets.length) return text;
    const pages = await notePagesByTarget({ supabase, origin, space, targets });
    return pages.size
      ? linkWikilinks(text, (target) => pages.get(target))
      : text;
  }
  const titles = pageRefTitles(text);
  if (!titles.length) return text;
  const pages = await nodePagesByTitle({ supabase, origin, space, titles });
  return pages.size ? linkPageRefs(text, (title) => pages.get(title)) : text;
};

// The node with its body's references to visible nodes turned into links.
export const withLinkedPageRefs = async ({
  supabase,
  origin,
  found,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  found: FoundNode;
}): Promise<FoundNode> => {
  const full = found.contents.find((c) => c.variant === "full");
  if (!full) return found;
  const text = await linkReferences({
    supabase,
    origin,
    space: found.space,
    text: full.text,
  });
  if (text === full.text) return found;
  return {
    ...found,
    contents: found.contents.map((c) => (c === full ? { ...c, text } : c)),
  };
};
