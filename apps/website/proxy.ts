import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "~/utils/supabase/proxy";
import { canonicalSegment } from "~/utils/conversion/nodeAddress";

const NEGOTIATED_PATHS = new Set(["/schema/dg_base", "/schema/dg_core"]);
const ACCEPTABLE = /(\btext\/turtle\b|\btext\/\*|\*\/\*)/;

// Node and space addresses: `/id/<rid>` and `/space/<space url>`, each value
// one encoded segment, optionally followed by a representation suffix.
const PUBLIC_ADDRESS = /^\/(id|space)\/(.+?)(\/data|\/content)?$/;

const decodeSegment = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

// Redirects other spellings of an address to its canonical one, so each node
// has one IRI; adds the links from a page to its linked data. This works on the
// raw path, because Next decodes some delimiters in route params but not others.
const publicAddress = (request: NextRequest): NextResponse | undefined => {
  const match = PUBLIC_ADDRESS.exec(request.nextUrl.pathname);
  if (!match) return undefined;
  const [, kind, segment = "", suffix = ""] = match;
  if (suffix === "/content" && kind !== "id") return undefined;
  const value = decodeSegment(segment);
  if (value === undefined) return undefined;
  const address = `/${kind}/${canonicalSegment(value)}`;
  if (segment !== canonicalSegment(value)) {
    const target = request.nextUrl.clone();
    target.pathname = address + suffix;
    return NextResponse.redirect(target, 301);
  }
  const response = NextResponse.next();
  if (!suffix) {
    const dataUrl = `${request.nextUrl.origin}${address}/data`;
    response.headers.set(
      "Link",
      [
        `<${dataUrl}>; rel="alternate"; type="application/ld+json"`,
        `<${dataUrl}>; rel="describedby"; type="application/ld+json"`,
        `<${dataUrl}#it>; rel="cite-as"`,
      ].join(", "),
    );
  }
  return response;
};

export const proxy = async (request: NextRequest): Promise<NextResponse> => {
  const { pathname } = request.nextUrl;

  if (NEGOTIATED_PATHS.has(pathname)) {
    const accept = request.headers.get("accept") ?? "";
    if (!ACCEPTABLE.test(accept)) {
      return new NextResponse("You have to Accept text/turtle", {
        status: 406,
        headers: { "Content-Type": "text/plain" },
      });
    }
    return NextResponse.next();
  }

  const publicResponse = publicAddress(request);
  if (publicResponse) return publicResponse;

  return await updateSession(request);
};

export const config = {
  matcher: [
    "/schema/dg_base",
    "/schema/dg_core",
    "/(auth/.*)",
    "/id/:path+",
    "/space/:path+",
  ],
};
