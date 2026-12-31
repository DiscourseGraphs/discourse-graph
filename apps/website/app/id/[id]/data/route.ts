import { NextResponse, type NextRequest } from "next/server";
import {
  chooseRepresentation,
  linkedDataResponse,
  readableFromAnyOrigin,
} from "~/utils/conversion/linkedDataResponse";
import type { PostgrestMaybeSingleResponse } from "@supabase/supabase-js";
import type { Tables } from "@repo/database/dbTypes";
import type { ColumnRow } from "@repo/database/inputTypes";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import {
  createApiResponse,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import { visitorClient } from "~/utils/supabase/public";
import { asJsonLD, nodeSlots, wrapJsonLd } from "~/utils/conversion/jsonld";
import { fetchConceptsByIds } from "~/utils/conversion/conceptQueries";
import { MIMETYPES, type DocType } from "~/utils/conversion/convert";
import {
  findNode,
  loadConceptAddresses,
  withLinkedPageRefs,
} from "~/utils/conversion/nodeLookup";
import {
  nodeContentUrl,
  nodeDataUrl,
  nodePath,
  spaceIri,
  valueFromParam,
} from "~/utils/conversion/nodeAddress";

type Concept = ColumnRow<"Concept">;
type PlatformAccount = Tables<"PlatformAccount">;

type SegmentData = { params: Promise<{ id: string }> };

const targetFormatOf = (request: NextRequest): DocType | "none" => {
  const format = request.nextUrl.searchParams.get("format") ?? "html";
  if (format === "none") return "none";
  return format in MIMETYPES ? (format as DocType) : "html";
};

// The JSON-LD description of one node, whose IRI is this address with `#it`.
// Query parameters: `format` (body format, or `none` to omit the body),
// `context` (add the node's relations), `schema` (with `context`, add their types).
export const GET = readableFromAnyOrigin(
  async (
    request: NextRequest,
    segmentData: SegmentData,
  ): Promise<NextResponse> => {
    const rid = valueFromParam((await segmentData.params).id);
    if (!rid)
      return createApiResponse(
        request,
        asPostgrestFailure("Node not found", "404", 404),
      );
    const origin = request.nextUrl.origin;
    const pageUrl = `${origin}${nodePath(rid)}`;
    const mediaType = chooseRepresentation({ request, pageUrl });
    if (mediaType instanceof NextResponse) return mediaType;
    const targetFormat = targetFormatOf(request);
    const withContext = request.nextUrl.searchParams.get("context");
    const withSchema = request.nextUrl.searchParams.get("schema");
    const supabase = await visitorClient();
    const found = await findNode({ supabase, rid });
    if ("failure" in found) return createApiResponse(request, found.failure);
    const { space, concept, contents } = await withLinkedPageRefs({
      supabase,
      origin,
      found,
    });
    const platform = space.platform;
    const fullContents = contents.find((c) => c.variant === "full");
    const title = contents.find((c) => c.variant === "direct");

    let schemas: Record<number, Concept> = {};
    let authors: Record<number, PlatformAccount> = {};
    let relations: Concept[] = [];
    let schemaIds = new Set<number>();
    if (withContext) {
      const relationsResult = (await supabase
        .from("Concept")
        .select("relations:concept_in_relations!inner(*)")
        .eq("id", concept.id)
        .maybeSingle()) as PostgrestMaybeSingleResponse<{
        relations: Concept[];
      }>;
      if (relationsResult.data?.relations?.length) {
        relations = relationsResult.data.relations;
        if (withSchema)
          schemaIds = new Set(
            relations.map((c) => c.schema_id).filter((id) => id !== null),
          );
      }
    }
    if (concept.schema_id) schemaIds.add(concept.schema_id);
    if (schemaIds.size > 0) {
      const schemaResponse = await supabase
        .from("Concept")
        .select()
        .in("id", [...schemaIds]);
      if (schemaResponse.error)
        return createApiResponse(request, schemaResponse);
      schemas = Object.fromEntries(schemaResponse.data.map((s) => [s.id, s]));
    }
    const authorIds = new Set<number>([
      ...relations.map((r) => r.author_id).filter((id) => id !== null),
      ...Object.values(schemas)
        .map((s) => s.author_id)
        .filter((id) => id !== null),
    ]);
    if (concept.author_id) authorIds.add(concept.author_id);
    if (authorIds.size > 0) {
      // Anonymous readers may not see accounts; the node is served without them.
      const authorsResponse = await supabase
        .from("PlatformAccount")
        .select()
        .in("id", [...authorIds]);
      if (authorsResponse.data)
        authors = Object.fromEntries(
          authorsResponse.data.map((a) => [a.id, a]),
        );
    }

    // The nodes that the node's slots name, so that their IRIs are known.
    const slotTargets = await fetchConceptsByIds(
      supabase,
      Object.values(nodeSlots(concept)),
    );
    const addresses = await loadConceptAddresses({
      supabase,
      origin,
      concepts: [
        concept,
        ...relations,
        ...Object.values(schemas),
        ...Object.values(slotTargets),
      ],
    });
    if ("failure" in addresses)
      return createApiResponse(request, addresses.failure);
    const isAddressed = (c: Concept): boolean =>
      addresses.iriOf(c.id) !== undefined;

    const relationsJLD = withContext
      ? relations.filter(isAddressed).map((c) =>
          asJsonLD({
            platform,
            concept: c,
            addresses,
            schema: c.schema_id ? schemas[c.schema_id] : undefined,
            author: c.author_id ? authors[c.author_id] : undefined,
          }),
        )
      : [];
    const schemasJLD = withSchema
      ? Object.values(schemas)
          .filter(isAddressed)
          .map((c) =>
            asJsonLD({
              platform,
              concept: c,
              addresses,
              author: c.author_id ? authors[c.author_id] : undefined,
            }),
          )
      : [];

    const baseJLDData = asJsonLD({
      platform,
      concept,
      addresses,
      title,
      schema: concept.schema_id ? schemas[concept.schema_id] : undefined,
      content: targetFormat === "none" ? undefined : fullContents,
      bodyUrl: nodeContentUrl({ origin, rid }),
      author: concept.author_id ? authors[concept.author_id] : undefined,
      targetFormat: targetFormat === "none" ? undefined : targetFormat,
      containerIri: spaceIri({ origin, spaceUrl: space.url }),
    });

    const documentUrl = nodeDataUrl({ origin, rid });
    const jsonLdData =
      relationsJLD.length > 0 || schemasJLD.length > 0
        ? [baseJLDData, ...relationsJLD, ...schemasJLD]
        : baseJLDData;
    return linkedDataResponse({
      data: wrapJsonLd({ json: jsonLdData, origin, documentUrl }),
      mediaType,
      pageUrl,
    });
  },
);

export const OPTIONS = defaultOptionsHandler;
