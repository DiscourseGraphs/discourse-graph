import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { escapeHtml } from "~/utils/conversion/htmlEscape";

export type DocType = "obsidian" | "roam" | "html" | "markdown";

export const MIMETYPES: Record<DocType, string> = {
  obsidian: "text/x-obsidian",
  markdown: "text/markdown",
  roam: "application/x-roam+json",
  html: "text/html",
};

const markdownTypes: Set<DocType> = new Set(["obsidian", "roam", "markdown"]);

const FRONTMATTER_RE = /^---[ \t]*\n((?:[^\n]*\n)*?)---[ \t]*(?:\n|$)/;

// Obsidian notes start with YAML frontmatter: metadata, kept apart from the body.
export const splitFrontmatter = (
  text: string,
): { frontmatter?: string; body: string } => {
  const normalized = text.replace(/\r\n?/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  if (!match) return { body: text };
  const frontmatter = match[1]!.replace(/\n$/, "");
  return {
    ...(frontmatter ? { frontmatter } : {}),
    body: normalized.substring(match[0].length),
  };
};

// Raw HTML in the markdown is escaped and dangerous link protocols are dropped,
// so the output needs no further sanitizing.
export const renderMarkdown = (text: string): string =>
  micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });

const markdownToHtml = (text: string, source: DocType): string => {
  if (source !== "obsidian") return renderMarkdown(text);
  const { frontmatter, body } = splitFrontmatter(text);
  const yaml = frontmatter
    ? `<pre class="frontmatter"><code class="language-yaml">${escapeHtml(frontmatter)}</code></pre>\n`
    : "";
  return yaml + renderMarkdown(body);
};

export const convert = (
  text: string,
  source: DocType,
  dest: DocType,
): string => {
  if (source === dest) return text;
  // punt details
  if (markdownTypes.has(source) && markdownTypes.has(dest)) return text;
  if (markdownTypes.has(source) && dest === "html")
    return markdownToHtml(text, source);
  throw new Error(`Conversion from ${source} to ${dest} is not supported`);
};
