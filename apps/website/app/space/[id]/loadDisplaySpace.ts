import { cache } from "react";
import { requestOrigin } from "~/utils/requestOrigin";
import {
  fetchAllPages,
  fetchSpaceTitles,
} from "~/utils/conversion/conceptQueries";
import type { Json } from "@repo/database/dbTypes";
import type { ColumnRow } from "@repo/database/inputTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { canListSpace, visitorClient } from "~/utils/supabase/public";
import { contextUrl, schemaLabel } from "~/utils/conversion/jsonld";
import { findSpaceByUrl } from "~/utils/conversion/nodeLookup";
import {
  nodePath,
  ridOfConcept,
  spaceDataUrl,
  spaceIri,
  spacePath,
} from "~/utils/conversion/nodeAddress";

type Concept = ColumnRow<"Concept">;

export type SpaceEntry = { title: string; href: string };

export type NodeTypeSection = { label: string; nodes: SpaceEntry[] };

export type DisplaySpace = {
  name: string;
  platform: string;
  url: string;
  pageUrl: string;
  dataUrl: string;
  nodeSections: NodeTypeSection[];
  nodeTypes: SpaceEntry[];
  relationTypes: SpaceEntry[];
  relationCount: number;
  jsonLd: Record<string, Json>;
};

const fetchSpaceConcepts = (
  supabase: DGSupabaseClient,
  spaceId: number,
): Promise<Concept[]> =>
  fetchAllPages((start, end) =>
    supabase
      .from("Concept")
      .select()
      .eq("space_id", spaceId)
      .order("id")
      .range(start, end),
  );

const byTitle = (a: SpaceEntry, b: SpaceEntry): number =>
  a.title.localeCompare(b.title);

// Lists what the visitor can see in a space. Returns undefined when the space
// does not exist or the visitor may not list it.
export const loadDisplaySpace = cache(
  async (spaceUrl: string): Promise<DisplaySpace | undefined> => {
    const supabase = await visitorClient();
    const space = await findSpaceByUrl({ supabase, spaceUrl });
    if ("failure" in space) return undefined;
    if (!(await canListSpace({ supabase, spaceId: space.id })))
      return undefined;
    const [concepts, titles] = await Promise.all([
      fetchSpaceConcepts(supabase, space.id),
      fetchSpaceTitles(supabase, space.id),
    ]);
    const entryOf = (concept: Concept): SpaceEntry | undefined =>
      concept.source_local_id
        ? {
            title: concept.is_schema
              ? schemaLabel(concept)
              : (titles.get(concept.source_local_id) ?? concept.name),
            href: nodePath(
              ridOfConcept({
                spaceUrl: space.url,
                localId: concept.source_local_id,
                isSchema: concept.is_schema,
              }),
            ),
          }
        : undefined;

    const schemas = new Map(
      concepts.filter((c) => c.is_schema).map((c) => [c.id, c]),
    );
    const sections = new Map<string, SpaceEntry[]>();
    for (const concept of concepts) {
      if (concept.is_schema || concept.is_relation) continue;
      const entry = entryOf(concept);
      if (!entry) continue;
      const schema = concept.schema_id
        ? schemas.get(concept.schema_id)
        : undefined;
      const label = schema ? schemaLabel(schema) : "Other";
      sections.set(label, [...(sections.get(label) ?? []), entry]);
    }
    const typeEntries = (isRelation: boolean): SpaceEntry[] =>
      [...schemas.values()]
        .filter((c) => c.is_relation === isRelation)
        .map(entryOf)
        .filter((e): e is SpaceEntry => e !== undefined)
        .sort(byTitle);

    const origin = await requestOrigin();
    const dataUrl = spaceDataUrl({ origin, spaceUrl: space.url });
    return {
      name: space.name,
      platform: space.platform,
      url: space.url,
      pageUrl: `${origin}${spacePath(space.url)}`,
      dataUrl,
      nodeSections: [...sections.entries()]
        .map(([label, nodes]) => ({ label, nodes: nodes.sort(byTitle) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      nodeTypes: typeEntries(false),
      relationTypes: typeEntries(true),
      relationCount: concepts.filter((c) => c.is_relation && !c.is_schema)
        .length,
      jsonLd: {
        "@context": contextUrl(origin),
        "@id": spaceIri({ origin, spaceUrl: space.url }),
        "@type": "Container",
        label: space.name,
        sameAs: space.url,
      },
    };
  },
);
