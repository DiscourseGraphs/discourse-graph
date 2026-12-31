import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import {
  obsidianImageEmbeds,
  obsidianImageEmbedsHtml,
} from "./obsidianImageEmbeds";
import type { ResolvePublishedImage } from "./publishedImages";

const markdownTypes = [
  "text/markdown",
  "text/obsidian+markdown",
  "text/roam+markdown",
];

const escapedCharacters: Record<string, string> = {
  "&amp;": "&",
  "&quot;": '"',
  "&lt;": "<",
  "&gt;": ">",
};

export const NodeBody = async ({
  contents,
  resolveImage,
}: {
  contents: { content_type: string; text: string | null }[];
  resolveImage?: ResolvePublishedImage;
}): Promise<React.ReactElement | null> => {
  const markdown = contents.find(
    (row) => row.text !== null && markdownTypes.includes(row.content_type),
  );
  if (!markdown || markdown.text === null) {
    const text = contents.find(
      (row) => row.content_type === "text/plain",
    )?.text;
    return text ? <p className="whitespace-pre-wrap">{text}</p> : null;
  }
  const obsidian = markdown.content_type === "text/obsidian+markdown";
  const source = obsidian
    ? markdown.text
        .replace(/\r\n?/g, "\n")
        .replace(/^---[ \t]*\n(?:[^\n]*\n)*?---[ \t]*(?:\n|$)/, "")
    : markdown.text;
  // Insert only micromark output with raw HTML and dangerous protocols disabled.
  const html = micromark(source, {
    extensions: obsidian ? [gfm(), obsidianImageEmbeds] : [gfm()],
    htmlExtensions: obsidian
      ? [gfmHtml(), obsidianImageEmbedsHtml]
      : [gfmHtml()],
  });
  let bodyHtml = "";
  let end = 0;
  for (const match of html.matchAll(
    /<img src="([^"]*)" alt="([^"]*)"(?: title="[^"]*")?( data-obsidian-embed="")? \/>/g,
  )) {
    const [tag, escapedLocator = "", alt = "", wikiEmbed] = match;
    const locator = escapedLocator.replace(
      /&(?:amp|quot|lt|gt);/g,
      (entity) => escapedCharacters[entity] ?? entity,
    );
    const src = locator
      ? await resolveImage?.(locator, obsidian && !wikiEmbed)
      : undefined;
    bodyHtml += html.slice(end, match.index);
    // The resolver supplies a generated raster data URL. Alt text stays HTML-escaped.
    bodyHtml += src ? `<img src="${src}" alt="${alt}" />` : alt;
    end = match.index + tag.length;
  }
  bodyHtml += html.slice(end);
  return (
    <article
      className="prose prose-slate max-w-none break-words"
      dangerouslySetInnerHTML={{ __html: bodyHtml }}
    />
  );
};
