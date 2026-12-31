import { NextResponse, type NextRequest } from "next/server";
import { readableFromAnyOrigin } from "~/utils/conversion/linkedDataResponse";
import type { Json } from "@repo/database/dbTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import {
  createApiResponse,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import { visitorClient } from "~/utils/supabase/public";
import { convert, MIMETYPES, type DocType } from "~/utils/conversion/convert";
import {
  findNode,
  loadConceptAddresses,
  withLinkedPageRefs,
} from "~/utils/conversion/nodeLookup";
import type { FoundNode } from "~/utils/conversion/nodeLookup";
import { escapeHtml, jsonForScript } from "~/utils/conversion/htmlEscape";
import { asJsonLD, nodeSlots, wrapJsonLd } from "~/utils/conversion/jsonld";
import { fetchConceptsByIds } from "~/utils/conversion/conceptQueries";
import { spaceIri, valueFromParam } from "~/utils/conversion/nodeAddress";

type SegmentData = { params: Promise<{ id: string }> };

// Scripts never run in the raw body, even if rendering lets something through.
const RAW_BODY_CSP =
  "sandbox; default-src 'none'; img-src * data:; media-src *";

const nodeJsonLd = async ({
  supabase,
  origin,
  found,
}: {
  supabase: DGSupabaseClient;
  origin: string;
  found: FoundNode;
}): Promise<Record<string, Json> | undefined> => {
  const { concept, contents, space } = found;
  const [schemaResponse, authorResponse] = await Promise.all([
    concept.schema_id
      ? supabase
          .from("Concept")
          .select()
          .eq("id", concept.schema_id)
          .maybeSingle()
      : Promise.resolve(undefined),
    concept.author_id
      ? supabase
          .from("PlatformAccount")
          .select()
          .eq("id", concept.author_id)
          .maybeSingle()
      : Promise.resolve(undefined),
  ]);
  const schema = schemaResponse?.data ?? undefined;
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
      ...(schema ? [schema] : []),
      ...Object.values(slotTargets),
    ],
  });
  if ("failure" in addresses) return undefined;
  return wrapJsonLd({
    origin,
    json: asJsonLD({
      platform: space.platform,
      concept,
      addresses,
      title: contents.find((c) => c.variant === "direct"),
      schema,
      // Anonymous readers may not see accounts; the metadata goes without them.
      author: authorResponse?.data ?? undefined,
      containerIri: spaceIri({ origin, spaceUrl: space.url }),
    }),
  });
};

// Serves the node's body alone, the resource that the JSON-LD `description`
// names, with the node's JSON-LD in the head. `format` picks the body format.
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
    const format = request.nextUrl.searchParams.get("format") ?? "html";
    const targetFormat: DocType =
      format in MIMETYPES ? (format as DocType) : "html";
    const supabase = await visitorClient();
    const unlinked = await findNode({ supabase, rid });
    if ("failure" in unlinked)
      return createApiResponse(request, unlinked.failure);
    const found = await withLinkedPageRefs({
      supabase,
      origin: request.nextUrl.origin,
      found: unlinked,
    });
    const { space, contents } = found;
    const fullContents = contents.find((c) => c.variant === "full");
    if (!fullContents)
      return createApiResponse(
        request,
        asPostgrestFailure("Resource content not found", "404", 404),
      );
    const source: DocType = space.platform === "Obsidian" ? "obsidian" : "roam";
    const text = convert(fullContents.text, source, targetFormat);
    if (targetFormat !== "html")
      return new NextResponse(text, {
        headers: {
          "Content-Type": `${MIMETYPES[targetFormat]}; charset=utf-8`,
        },
      });
    const title = contents.find((c) => c.variant === "direct")?.text ?? "";
    const jsonLd = await nodeJsonLd({
      supabase,
      origin: request.nextUrl.origin,
      found,
    });
    const jsonLdScript = jsonLd
      ? `<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`
      : "";
    const document = `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
${jsonLdScript}
</head>
<body>
${text}
</body></html>
`;
    return new NextResponse(document, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": RAW_BODY_CSP,
      },
    });
  },
);

export const OPTIONS = defaultOptionsHandler;
