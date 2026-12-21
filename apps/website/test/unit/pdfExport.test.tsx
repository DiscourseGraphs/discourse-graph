import React from "react";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Text, View } from "@react-pdf/renderer";
import {
  PdfImage,
  isWebUrl,
  keepIndentation,
  renderParagraphChildren,
} from "~/utils/pdf/createPdfZip";
import * as pdfZip from "~/utils/pdf/createPdfZip";
import { POST } from "~/api/pdf/route";

describe("keepIndentation", () => {
  it("turns leading spaces and tabs into non-breaking spaces", () => {
    expect(keepIndentation("a\n  b\n\tc")).toBe("a\n  b\n    c");
  });

  it("leaves spaces after the first character unchanged", () => {
    expect(keepIndentation("x = 1;  // note")).toBe("x = 1;  // note");
  });
});

describe("isWebUrl", () => {
  it("accepts http and https URLs only", () => {
    expect(isWebUrl("https://example.com/a.png")).toBe(true);
    expect(isWebUrl("HTTP://example.com/a.png")).toBe(true);
    for (const src of [
      "/etc/hosts.png",
      "file:///tmp/a.png",
      "data:image/png;base64,AAAA",
      "./a.png",
      undefined,
    ])
      expect(isWebUrl(src)).toBe(false);
  });
});

describe("renderParagraphChildren", () => {
  const image = (src: string): React.ReactElement => <PdfImage src={src} />;

  it("keeps inline pieces together in one Text", () => {
    const blocks = renderParagraphChildren([
      "Some ",
      <strong key="b">bold</strong>,
      " text",
    ]);
    expect(blocks).toHaveLength(1);
    expect((blocks[0] as React.ReactElement).type).toBe(Text);
  });

  it("splits the text around an image", () => {
    const blocks = renderParagraphChildren([
      "Before ",
      image("https://example.com/a.png"),
      " after",
    ]) as React.ReactElement[];
    expect(blocks.map((block) => block.type)).toEqual([Text, View, Text]);
  });

  it("drops a refused image without splitting the text", () => {
    const blocks = renderParagraphChildren([
      "Before ",
      image("/etc/secret.png"),
      " after",
    ]);
    expect(blocks).toHaveLength(1);
  });
});

const pdfRequest = ({
  origin,
  body,
}: {
  origin?: string;
  body: unknown;
}): NextRequest =>
  new NextRequest("http://localhost/api/pdf", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
  });

const validBody = { files: [{ title: "Page.pdf", content: "Hello" }] };

describe("POST /api/pdf", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refuses a request with no Origin header", async () => {
    const response = await POST(pdfRequest({ body: validBody }));
    expect(response.status).toBe(403);
  });

  it("refuses a request from an origin outside the allowlist", async () => {
    const response = await POST(
      pdfRequest({ origin: "https://example.com", body: validBody }),
    );
    expect(response.status).toBe(403);
  });

  it("rejects a body without a valid files list", async () => {
    for (const body of [
      {},
      { files: [] },
      { files: [{ title: "Page.pdf" }] },
      null,
    ]) {
      const response = await POST(
        pdfRequest({ origin: "https://roamresearch.com", body }),
      );
      expect(response.status).toBe(400);
    }
  });

  it("rejects a body that is not JSON", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/pdf", {
        method: "POST",
        headers: { Origin: "https://roamresearch.com" },
        body: "{not json",
      }),
    );
    expect(response.status).toBe(400);
  });

  it("returns a zip with CORS headers for an allowed origin", async () => {
    const response = await POST(
      pdfRequest({ origin: "https://roamresearch.com", body: validBody }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://roamresearch.com",
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Zip files start with the "PK" signature.
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
  });

  it("answers 413 with CORS headers when the zip is too large", async () => {
    vi.spyOn(pdfZip, "createPdfZip").mockResolvedValue(Buffer.alloc(5_000_000));
    const response = await POST(
      pdfRequest({ origin: "https://roamresearch.com", body: validBody }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://roamresearch.com",
    );
  });

  it("answers 413 with CORS headers when the images are too large", async () => {
    vi.spyOn(pdfZip, "createPdfZip").mockRejectedValue(
      new pdfZip.PdfTooLargeError("Images exceed the size limit"),
    );
    const response = await POST(
      pdfRequest({ origin: "https://roamresearch.com", body: validBody }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://roamresearch.com",
    );
  });
});
