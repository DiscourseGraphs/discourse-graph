import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { NodeBody } from "../../app/id/[id]/NodeBody";
import { resolvePublishedImages } from "../../app/id/[id]/publishedImages";
import type { ResolvePublishedImage } from "../../app/id/[id]/publishedImages";

afterEach(() => vi.unstubAllGlobals());

const render = async (
  contentType: string,
  text: string,
  resolveImage?: ResolvePublishedImage,
): Promise<string> =>
  renderToStaticMarkup(
    await NodeBody({
      contents: [{ content_type: contentType, text }],
      resolveImage,
    }),
  );

it("renders stored Markdown and GitHub table and task syntax", async () => {
  const html = await render(
    "text/roam+markdown",
    "# Claim\n\n| A | B |\n|---|---|\n| **yes** | ~~no~~ |\n\n- [x] done",
  );
  for (const markup of [
    "<h1>Claim</h1>",
    "<table>",
    "<strong>yes</strong>",
    "<del>no</del>",
    'type="checkbox"',
  ])
    expect(html).toContain(markup);
});

it("omits leading Obsidian properties and escapes raw HTML", async () => {
  const html = await render(
    "text/obsidian+markdown",
    "---\r\nproperty: hidden\r\n---\r\n**hello** <b>literal</b>",
  );
  expect(html).toContain("<strong>hello</strong>");
  expect(html).toContain("&lt;b&gt;");
  expect(html).not.toContain("property");
});

it("preserves plain text and leaves unknown content types unrendered", async () => {
  expect(await render("text/plain", "**literal**")).toContain("**literal**");
  expect(await render("application/json", "{}")).toBe("");
});

it("preserves the body and thematic break after empty Obsidian properties", async () => {
  const html = await render(
    "text/obsidian+markdown",
    "---\n---\nBody\n\n---\nNext",
  );
  expect(html).toContain("<p>Body</p>");
  expect(html).toContain("<hr");
  expect(html).toContain("<p>Next</p>");
});

it.each(["\n", "\r\n", "\r"])(
  "preserves the body after padded Obsidian fences with %j line endings",
  async (eol) => {
    const html = await render(
      "text/obsidian+markdown",
      ["--- ", "property: hidden", "---\t", "Keep me", "", "---", "Next"].join(
        eol,
      ),
    );
    expect(html).not.toContain("property");
    expect(html).toContain("<p>Keep me</p>");
    expect(html).toContain("<hr");
  },
);

it.each(["text/roam+markdown", "text/obsidian+markdown"])(
  "renders inline and reference images as escaped alt text for %s",
  async (type) => {
    const html = await render(
      type,
      '![**Local** &amp; file](figures/local.png "Local figure") and ![Remote][figure]\n\n[figure]: https://example.org/remote.png',
    );
    expect(html).toContain("<p>Local &amp; file and Remote</p>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain(".png");
  },
);

const supabaseUrl = "https://storage.example.org";
const publishableKey = "test-key";
const filehash = "a".repeat(64);
const roamLocator = "https://example.org/figure.png?width=200&height=100";

it.each([
  [
    "text/roam+markdown",
    `![Figure &amp; notes][figure]\n\n[figure]: ${roamLocator}`,
    roamLocator,
  ],
  [
    "text/obsidian+markdown",
    "![Figure &amp; notes](attachments/My%20figure.png)",
    "attachments/My figure.png",
  ],
  [
    "text/obsidian+markdown",
    "![[attachments/My figure.png|Figure & notes]]",
    "attachments/My figure.png",
  ],
  [
    "text/obsidian+markdown",
    "| Attachment |\n| --- |\n| ![[attachments/My figure.png\\|Figure & notes]] |",
    "attachments/My figure.png",
  ],
])(
  "renders a published raster image in %s",
  async (type, markdown, filepath) => {
    const fetchImage = vi
      .fn()
      .mockResolvedValue(
        new Response("bytes", { headers: { "Content-Type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetchImage);
    const resolver = resolvePublishedImages({
      supabaseUrl,
      publishableKey,
      loadReferences: () => Promise.resolve([{ filepath, filehash }]),
    });

    const html = await render(type, markdown, resolver);

    expect(html).toContain(
      '<img src="data:image/png;base64,Ynl0ZXM=" alt="Figure &amp; notes" />',
    );
    expect(html).not.toContain(filepath);
    expect(fetchImage).toHaveBeenCalledExactlyOnceWith(
      new URL(`/storage/v1/object/assets/${filehash}`, supabaseUrl),
      expect.objectContaining({
        cache: "no-store",
        redirect: "error",
        headers: {
          apikey: publishableKey,
          Authorization: `Bearer ${publishableKey}`,
        },
      }),
    );
  },
);

it.each([
  { status: 404, type: "image/png" },
  { status: 403, type: "image/png" },
  { status: 200, type: "image/svg+xml" },
  { status: 200, type: "text/html" },
])(
  "keeps the image label when storage returns $status $type",
  async ({ status, type }) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("bytes", { status, headers: { "Content-Type": type } }),
        ),
    );
    const resolver = resolvePublishedImages({
      supabaseUrl,
      publishableKey,
      loadReferences: () =>
        Promise.resolve([{ filepath: "attachments/figure.png", filehash }]),
    });

    const html = await render(
      "text/obsidian+markdown",
      "![[attachments/figure.png|Figure]]",
      resolver,
    );

    expect(html).toContain("<p>Figure</p>");
    expect(html).not.toContain("<img");
  },
);

it("does not fetch unrecorded image paths or resolve embeds inside code", async () => {
  const fetchImage = vi.fn();
  vi.stubGlobal("fetch", fetchImage);
  const resolver = resolvePublishedImages({
    supabaseUrl,
    publishableKey,
    loadReferences: () =>
      Promise.resolve([{ filepath: "attachments/figure.png", filehash }]),
  });

  const html = await render(
    "text/obsidian+markdown",
    "![Remote](https://example.org/remote.png) and ![[figure.png|No exact record]]\n\n`![[attachments/figure.png]]`",
    resolver,
  );

  expect(html).toContain("<p>Remote and No exact record</p>");
  expect(html).toContain("<code>![[attachments/figure.png]]</code>");
  expect(fetchImage).not.toHaveBeenCalled();
});

it("bounds inline bytes even when storage omits the object size", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(new Uint8Array(2 * 1024 * 1024), {
        headers: { "Content-Type": "image/png" },
      }),
    ),
  );
  const resolver = resolvePublishedImages({
    supabaseUrl,
    publishableKey,
    loadReferences: () =>
      Promise.resolve([{ filepath: "figure.png", filehash }]),
  });

  const html = await render(
    "text/obsidian+markdown",
    "![Large figure](figure.png)",
    resolver,
  );

  expect(html).toContain("<p>Large figure</p>");
  expect(html).not.toContain("<img");
});
