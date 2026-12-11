import { NextResponse, type NextRequest } from "next/server";
import { negotiate } from "~/utils/conversion/negotiate";

const OFFERS = [
  "application/ld+json",
  "application/json",
  "text/html",
] as const;

export type JsonMediaType = Exclude<(typeof OFFERS)[number], "text/html">;

// Forces JSON-LD whatever the Accept header says, so that a browser link can
// show the data instead of being sent back to the page.
export const FORCE_JSON_LD_QUERY = "as=jsonld";

// Chooses how `<address>/data` answers: JSON-LD, or a 303 to the web page for
// readers that prefer HTML, or a 406 for readers that accept neither (such as
// Turtle-only clients). Call it before loading anything.
export const chooseRepresentation = ({
  request,
  pageUrl,
}: {
  request: NextRequest;
  pageUrl: string;
}): JsonMediaType | NextResponse => {
  if (request.nextUrl.searchParams.get("as") === "jsonld")
    return "application/ld+json";
  const chosen = negotiate(request.headers.get("accept"), OFFERS);
  if (chosen === "text/html") {
    const response = NextResponse.redirect(pageUrl, 303);
    response.headers.set("Vary", "Accept");
    return response;
  }
  if (chosen) return chosen;
  return new NextResponse(
    "Available as application/ld+json, or text/html at the address without /data",
    {
      status: 406,
      headers: { "Content-Type": "text/plain", Vary: "Accept" },
    },
  );
};

export const linkedDataResponse = ({
  data,
  mediaType,
  pageUrl,
}: {
  data: unknown;
  mediaType: JsonMediaType;
  pageUrl: string;
}): NextResponse =>
  NextResponse.json(data, {
    status: 200,
    headers: {
      "Content-Type": mediaType,
      Vary: "Accept",
      Link: `<${pageUrl}>; rel="alternate"; type="text/html"`,
    },
  });

type RouteHandler<Segment> = (
  request: NextRequest,
  segmentData: Segment,
) => Promise<NextResponse>;

// Linked data is public, so any site may read it, errors included. `*` never
// comes with credentials: cross-origin readers get the anonymous view.
// `Link` carries the page's and data's addresses.
export const readableFromAnyOrigin =
  <Segment>(handler: RouteHandler<Segment>): RouteHandler<Segment> =>
  async (request, segmentData) => {
    const response = await handler(request, segmentData);
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Expose-Headers", "Link");
    return response;
  };
