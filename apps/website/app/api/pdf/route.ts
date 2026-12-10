import { NextRequest, NextResponse } from "next/server";
import cors, { isAllowedOrigin } from "~/utils/llm/cors";
import {
  PdfTooLargeError,
  createPdfZip,
  type PdfFile,
} from "~/utils/pdf/createPdfZip";

export const runtime = "nodejs";
export const maxDuration = 300;

// Vercel replaces a response over 4.5 MB with its own 413, which has no CORS
// headers, so the browser cannot read it. Answer 413 ourselves first.
const MAX_RESPONSE_BYTES = 4_400_000;

type PdfPayload = {
  files?: PdfFile[];
};

const tooLarge = (request: NextRequest, error: string): NextResponse =>
  cors(request, NextResponse.json({ error }, { status: 413 })) as NextResponse;

const isPdfFile = (file: unknown): file is PdfFile =>
  typeof file === "object" &&
  file !== null &&
  typeof (file as PdfFile).title === "string" &&
  typeof (file as PdfFile).content === "string";

/** Returns a zip of one PDF per file, rendered from each file's markdown. */
export const POST = async (request: NextRequest): Promise<NextResponse> => {
  // A deterrent only: non-browser clients can set any Origin header.
  const origin = request.headers.get("origin");
  if (!origin || !isAllowedOrigin(origin)) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
  }
  try {
    // Invalid JSON is a bad request, not a server error.
    const payload = (await request
      .json()
      .catch(() => null)) as PdfPayload | null;
    const files = payload?.files;
    if (!Array.isArray(files) || !files.length || !files.every(isPdfFile)) {
      return cors(
        request,
        NextResponse.json(
          { error: "files must be a non-empty list of {title, content}" },
          { status: 400 },
        ),
      ) as NextResponse;
    }
    const zip = await createPdfZip(files);
    if (zip.length > MAX_RESPONSE_BYTES)
      return tooLarge(
        request,
        `PDF zip is ${zip.length} bytes, over the size limit`,
      );
    return cors(
      request,
      new NextResponse(new Uint8Array(zip), {
        status: 200,
        headers: { "Content-Type": "application/zip" },
      }),
    ) as NextResponse;
  } catch (e) {
    if (e instanceof PdfTooLargeError) return tooLarge(request, e.message);
    const message = e instanceof Error ? e.message : "Unexpected error";
    return cors(
      request,
      NextResponse.json({ error: message }, { status: 500 }),
    ) as NextResponse;
  }
};

export const OPTIONS = (request: NextRequest): NextResponse =>
  cors(request, new NextResponse(null, { status: 204 })) as NextResponse;
