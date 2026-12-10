import http from "node:http";
import { deflateSync } from "node:zlib";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MAX_IMAGE_BYTES,
  createImageLoader,
  fetchPublicImage,
  isPublicAddress,
} from "~/utils/pdf/fetchPublicImage";

// Lets the render tests load images from the local test server, which the
// real loader refuses as a loopback address.
const allowAll = vi.hoisted(() => ({ value: false }));
vi.mock("~/utils/pdf/fetchPublicImage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("~/utils/pdf/fetchPublicImage")>();
  return {
    ...actual,
    createImageLoader: (
      options: Parameters<typeof actual.createImageLoader>[0] = {},
    ) =>
      actual.createImageLoader(
        allowAll.value ? { ...options, isAllowedAddress: () => true } : options,
      ),
  };
});

const { createPdfZip, PdfTooLargeError } = await import(
  "~/utils/pdf/createPdfZip"
);

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes: Buffer): number => {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, checksum]);
};
// A 1x1 red PNG.
const header = Buffer.alloc(13);
header.writeUInt32BE(1, 0);
header.writeUInt32BE(1, 4);
header[8] = 8;
header[9] = 2;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk("IHDR", header),
  pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0]))),
  pngChunk("IEND", Buffer.alloc(0)),
]);

// A body of the given size that starts like a PNG, so it passes the format
// check and reaches the size and network checks.
const pngLike = (size: number): Buffer =>
  Buffer.concat([png.subarray(0, 8), Buffer.alloc(size - 8)]);

let server: http.Server;
let base = "";
const hits: string[] = [];

beforeAll(async () => {
  server = http.createServer((request, response) => {
    hits.push(request.url ?? "");
    if (request.url === "/a.png") {
      response.writeHead(200, { "Content-Type": "image/png" });
      response.end(png);
    } else if (request.url === "/redirect") {
      response.writeHead(302, { Location: "/a.png" });
      response.end();
    } else if (request.url === "/not-an-image") {
      response.writeHead(200);
      response.end(Buffer.alloc(Math.ceil(MAX_IMAGE_BYTES * 0.6)));
    } else if (request.url?.startsWith("/big")) {
      // Over half the limit: two of them exceed it together.
      response.writeHead(200);
      response.end(pngLike(Math.ceil(MAX_IMAGE_BYTES * 0.6)));
    } else if (request.url === "/diagram.svg") {
      // Text in an unregistered font makes react-pdf throw if it gets the SVG.
      response.writeHead(200, { "Content-Type": "image/svg+xml" });
      response.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text x="10" y="30" font-family="sans-serif">hi</text></svg>',
      );
    } else if (request.url === "/bad-redirect") {
      response.writeHead(302, { Location: "http://[" });
      response.end();
    } else if (request.url === "/trickle") {
      // Sends a byte at a time, never idle long enough for a socket timeout.
      response.writeHead(200);
      response.write(png.subarray(0, 8));
      const interval = setInterval(() => response.write("x"), 20);
      response.on("close", () => clearInterval(interval));
    } else if (request.url === "/broken") {
      // Sends part of an image, then drops the connection.
      response.writeHead(200, { "Content-Length": "1000" });
      response.write(pngLike(500));
      setTimeout(() => response.destroy(), 20);
    } else if (request.url === "/huge") {
      response.writeHead(200);
      response.end(pngLike(MAX_IMAGE_BYTES + 1));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  hits.length = 0;
  allowAll.value = false;
});

describe("isPublicAddress", () => {
  it("refuses private, loopback and link-local addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "0.0.0.0",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "not-an-ip",
    ])
      expect(isPublicAddress(address)).toBe(false);
  });

  it("accepts public addresses", () => {
    for (const address of ["8.8.8.8", "142.250.80.46", "2607:f8b0::1"])
      expect(isPublicAddress(address)).toBe(true);
  });
});

describe("fetchPublicImage", () => {
  it("refuses a host that resolves to a loopback address", async () => {
    await expect(fetchPublicImage(`${base}/a.png`)).rejects.toThrow(
      /Refused image host/,
    );
    expect(hits).toEqual([]);
  });

  it("refuses an IP address host without a DNS lookup", async () => {
    await expect(
      fetchPublicImage("http://169.254.169.254/latest/meta-data"),
    ).rejects.toThrow(/Refused image host/);
    await expect(fetchPublicImage("http://[::1]/a.png")).rejects.toThrow(
      /Refused image host/,
    );
  });

  it("refuses protocols other than http and https", async () => {
    await expect(fetchPublicImage("file:///etc/hosts")).rejects.toThrow(
      /Refused image URL/,
    );
  });

  it("follows a redirect and returns the image bytes", async () => {
    const bytes = await fetchPublicImage(`${base}/redirect`, {
      isAllowedAddress: () => true,
    });
    expect(bytes.equals(png)).toBe(true);
  });

  it("checks every redirect target against the address rule", async () => {
    let calls = 0;
    await expect(
      fetchPublicImage(`${base}/redirect`, {
        isAllowedAddress: () => calls++ === 0,
      }),
    ).rejects.toThrow(/Refused image host/);
    expect(hits).toEqual(["/redirect"]);
  });

  it("refuses an image that is not PNG or JPEG", async () => {
    await expect(
      fetchPublicImage(`${base}/diagram.svg`, { isAllowedAddress: () => true }),
    ).rejects.toThrow(/Not a PNG or JPEG/);
  });

  it("rejects an unparseable redirect without an uncaught error", async () => {
    await expect(
      fetchPublicImage(`${base}/bad-redirect`, {
        isAllowedAddress: () => true,
      }),
    ).rejects.toThrow(/Invalid redirect/);
  });

  it("refuses a non-image larger than the budget left without marking it exceeded", async () => {
    const budget: { remainingBytes: number; exceeded?: boolean } = {
      remainingBytes: 100,
    };
    await expect(
      fetchPublicImage(`${base}/not-an-image`, {
        isAllowedAddress: () => true,
        budget,
      }),
    ).rejects.toThrow(/Not a PNG or JPEG/);
    expect(budget).toEqual({ remainingBytes: 100 });
  });

  it("gives back the bytes of a refused format", async () => {
    const budget = { remainingBytes: MAX_IMAGE_BYTES };
    await expect(
      fetchPublicImage(`${base}/not-an-image`, {
        isAllowedAddress: () => true,
        budget,
      }),
    ).rejects.toThrow(/Not a PNG or JPEG/);
    expect(budget.remainingBytes).toBe(MAX_IMAGE_BYTES);
  });

  it("marks the budget exceeded when it cuts an image off", async () => {
    const budget: { remainingBytes: number; exceeded?: boolean } = {
      remainingBytes: 10,
    };
    await expect(
      fetchPublicImage(`${base}/a.png`, {
        isAllowedAddress: () => true,
        budget,
      }),
    ).rejects.toThrow(/too large/);
    expect(budget.exceeded).toBe(true);
  });

  it("stops an image over the size limit", async () => {
    await expect(
      fetchPublicImage(`${base}/huge`, { isAllowedAddress: () => true }),
    ).rejects.toThrow(/too large/);
  });

  it("stops when the shared budget runs out", async () => {
    await expect(
      fetchPublicImage(`${base}/a.png`, {
        isAllowedAddress: () => true,
        budget: { remainingBytes: 10 },
      }),
    ).rejects.toThrow(/too large/);
  });
});

describe("fetchPublicImage deadline", () => {
  it("stops a fetch that trickles past the overall deadline", async () => {
    await expect(
      fetchPublicImage(`${base}/trickle`, {
        isAllowedAddress: () => true,
        timeoutMs: 200,
      }),
    ).rejects.toThrow(/timed out/);
  });
});

describe("createImageLoader", () => {
  it("gives back the bytes of a failed fetch", async () => {
    const budget = { remainingBytes: 10_000 };
    await expect(
      fetchPublicImage(`${base}/broken`, {
        isAllowedAddress: () => true,
        budget,
      }),
    ).rejects.toThrow();
    expect(budget.remainingBytes).toBe(10_000);
  });

  it("fetches each URL once per loader", async () => {
    const { load } = createImageLoader({ isAllowedAddress: () => true });
    const [first, second] = await Promise.all([
      load(`${base}/a.png`),
      load(`${base}/a.png`),
    ]);
    expect(first.equals(png) && second.equals(png)).toBe(true);
    expect(hits).toEqual(["/a.png"]);
  });
});

describe("createPdfZip images", () => {
  it("renders a linked image between text", async () => {
    allowAll.value = true;
    const zip = await createPdfZip([
      {
        title: "Page.pdf",
        content: `Before [![alt](${base}/a.png)](https://example.com) after`,
      },
    ]);
    expect(zip.length).toBeGreaterThan(0);
    expect(hits).toEqual(["/a.png"]);
  });

  it("exports the page without an image it refuses or cannot load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const zip = await createPdfZip([
      { title: "Page.pdf", content: `Text ![alt](${base}/a.png) more` },
      { title: "Other.pdf", content: `[![alt](${base}/missing.png)](${base})` },
    ]);
    expect(zip.length).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });

  it("leaves out an SVG instead of failing the export", async () => {
    allowAll.value = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const zip = await createPdfZip([
      { title: "Page.pdf", content: `Text ![alt](${base}/diagram.svg) more` },
    ]);
    expect(zip.length).toBeGreaterThan(0);
    expect(hits).toEqual(["/diagram.svg"]);
  });

  it("fails instead of leaving out one image over the limit", async () => {
    allowAll.value = true;
    await expect(
      createPdfZip([{ title: "Page.pdf", content: `![alt](${base}/huge)` }]),
    ).rejects.toBeInstanceOf(PdfTooLargeError);
  });

  it("fails when the images of all files exceed the limit together", async () => {
    allowAll.value = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      createPdfZip([
        { title: "One.pdf", content: `![alt](${base}/big1)` },
        { title: "Two.pdf", content: `![alt](${base}/big2)` },
      ]),
    ).rejects.toBeInstanceOf(PdfTooLargeError);
  });
});
