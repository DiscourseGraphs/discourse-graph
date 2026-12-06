import { describe, it, expect } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  chooseRepresentation,
  readableFromAnyOrigin,
} from "../../app/utils/conversion/linkedDataResponse";

const PAGE = "https://discoursegraphs.com/id/x";
const BROWSER =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const choose = (
  accept: string,
  query = "",
): ReturnType<typeof chooseRepresentation> =>
  chooseRepresentation({
    request: new NextRequest(`${PAGE}/data${query}`, { headers: { accept } }),
    pageUrl: PAGE,
  });

describe("chooseRepresentation", () => {
  it("sends browsers to the page", () => {
    const response = choose(BROWSER);
    expect(response).toBeInstanceOf(NextResponse);
    expect((response as NextResponse).status).toBe(303);
    expect((response as NextResponse).headers.get("location")).toBe(PAGE);
  });

  it("serves JSON-LD to a browser that asks for it in the query", () => {
    expect(choose(BROWSER, "?as=jsonld")).toBe("application/ld+json");
  });

  it("refuses readers that accept neither JSON nor HTML", () => {
    const response = choose("text/turtle");
    expect((response as NextResponse).status).toBe(406);
  });
});

describe("readableFromAnyOrigin", () => {
  it("lets any site read the response and its links, errors included", async () => {
    const handler = readableFromAnyOrigin(() =>
      Promise.resolve(
        NextResponse.json({ error: "Node not found" }, { status: 404 }),
      ),
    );
    const response = await handler(new NextRequest(`${PAGE}/data`), {});
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-expose-headers")).toBe("Link");
  });
});
