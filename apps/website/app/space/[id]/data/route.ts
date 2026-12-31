import { NextResponse, type NextRequest } from "next/server";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import {
  createApiResponse,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import { canListSpace, visitorClient } from "~/utils/supabase/public";
import { contextUrl } from "~/utils/conversion/jsonld";
import { findSpaceByUrl } from "~/utils/conversion/nodeLookup";
import {
  chooseRepresentation,
  linkedDataResponse,
  readableFromAnyOrigin,
} from "~/utils/conversion/linkedDataResponse";
import {
  nodeIri,
  ridOfConcept,
  spaceIri,
  spacePath,
  valueFromParam,
} from "~/utils/conversion/nodeAddress";

type SegmentData = { params: Promise<{ id: string }> };

// Local ids of the concepts whose own row or content changed after `after`.
const localIdsChangedAfter = async ({
  supabase,
  spaceId,
  after,
}: {
  supabase: DGSupabaseClient;
  spaceId: number;
  after: Date;
}): Promise<string[] | { message: string }> => {
  const [conceptResponse, contentResponse] = await Promise.all([
    supabase
      .from("my_concepts")
      .select("source_local_id")
      .eq("space_id", spaceId)
      .gt("last_modified", after.toISOString()),
    supabase
      .from("my_contents")
      .select("source_local_id")
      .eq("space_id", spaceId)
      .gt("last_modified", after.toISOString()),
  ]);
  if (conceptResponse.error) return conceptResponse.error;
  if (contentResponse.error) return contentResponse.error;
  return [
    ...new Set(
      [...conceptResponse.data, ...contentResponse.data]
        .map((c) => c.source_local_id)
        .filter((s) => s !== null),
    ),
  ];
};

// The JSON-LD description of a space, whose IRI is this address with `#it`:
// the nodes it holds, with the time each last changed.
// `after` (a date) limits the list to nodes changed since then.
export const GET = readableFromAnyOrigin(
  async (
    request: NextRequest,
    segmentData: SegmentData,
  ): Promise<NextResponse> => {
    const afterParam = request.nextUrl.searchParams.get("after");
    const after = afterParam ? new Date(afterParam) : undefined;
    if (after && isNaN(after.getTime()))
      return createApiResponse(
        request,
        asPostgrestFailure("after is not a date", "type"),
      );
    const spaceUrl = valueFromParam((await segmentData.params).id);
    if (!spaceUrl)
      return createApiResponse(
        request,
        asPostgrestFailure("Space not found", "404", 404),
      );
    const origin = request.nextUrl.origin;
    const pageUrl = `${origin}${spacePath(spaceUrl)}`;
    const mediaType = chooseRepresentation({ request, pageUrl });
    if (mediaType instanceof NextResponse) return mediaType;
    const supabase = await visitorClient();
    const space = await findSpaceByUrl({ supabase, spaceUrl });
    if ("failure" in space) return createApiResponse(request, space.failure);
    if (!(await canListSpace({ supabase, spaceId: space.id })))
      return createApiResponse(
        request,
        asPostgrestFailure("Space not found", "404", 404),
      );

    let conceptRequest = supabase
      .from("my_concepts")
      .select(
        "id, source_local_id, is_schema, last_modified, content_of_concept(last_modified)",
      )
      .eq("space_id", space.id);
    if (after) {
      const localIds = await localIdsChangedAfter({
        supabase,
        spaceId: space.id,
        after,
      });
      if (!Array.isArray(localIds))
        return createApiResponse(
          request,
          asPostgrestFailure(localIds.message, "500", 500),
        );
      conceptRequest = conceptRequest.in("source_local_id", localIds);
    }
    const conceptResponse = await conceptRequest;
    if (conceptResponse.error)
      return createApiResponse(request, conceptResponse);

    const nodes = new Map<string, string>();
    for (const {
      source_local_id,
      is_schema,
      content_of_concept,
      ...c
    } of conceptResponse.data) {
      if (source_local_id === null || is_schema === null || !c.last_modified)
        continue;
      let lastModified = c.last_modified;
      if (
        content_of_concept?.last_modified &&
        content_of_concept.last_modified > lastModified
      )
        lastModified = content_of_concept.last_modified;
      const iri = nodeIri({
        origin,
        rid: ridOfConcept({
          spaceUrl: space.url,
          localId: source_local_id,
          isSchema: is_schema,
        }),
      });
      const known = nodes.get(iri);
      if (known === undefined || known < lastModified)
        nodes.set(iri, lastModified);
    }

    const data = {
      "@context": contextUrl(origin),
      "@id": spaceIri({ origin, spaceUrl: space.url }),
      "@type": "Container",
      label: space.name,
      sameAs: space.url,
      page: pageUrl,
      container_of: [...nodes.entries()].map(([iri, lastModified]) => ({
        "@id": iri,
        modified: lastModified + "Z",
      })),
    };
    return linkedDataResponse({ data, mediaType, pageUrl });
  },
);

export const OPTIONS = defaultOptionsHandler;
