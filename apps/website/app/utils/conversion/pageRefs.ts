// Bodies keep references to other notes in their platform's syntax: Roam's
// `[[Title]]` and Obsidian's wikilinks. Before rendering, references to nodes
// the reader can see become markdown links to the node pages; the rest stay
// text.

// Inline code spans, whose content is never a reference.
const CODE_SPAN = /(`+)[\s\S]*?[^`]\1(?!`)|(`+)\2(?!`)/g;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

// Applies `rewrite` to the parts of the markdown outside code.
const outsideCode = (
  markdown: string,
  rewrite: (text: string) => string,
): string => {
  let fence: string | undefined;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length)
          fence = undefined;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      let result = "";
      let end = 0;
      for (const match of line.matchAll(CODE_SPAN)) {
        result += rewrite(line.slice(end, match.index)) + match[0];
        end = match.index + match[0].length;
      }
      return result + rewrite(line.slice(end));
    })
    .join("\n");
};

// Roam titles nest (`[[[[CLM]] - a claim]]`): the outermost reference that
// names a node wins, otherwise its inner references are tried.
type Ref = { start: number; end: number; title: string };

// The outermost balanced `[[…]]` references in a line. A tag (`#[[…]]`) or an
// alias target (`[label]([[…]])`) is not a reference to link.
const outermostRefs = (text: string): Ref[] => {
  const refs: Ref[] = [];
  let i = 0;
  while (i < text.length - 1) {
    if (!text.startsWith("[[", i)) {
      i += 1;
      continue;
    }
    let depth = 0;
    let j = i;
    while (j < text.length - 1) {
      if (text.startsWith("[[", j)) {
        depth += 1;
        j += 2;
      } else if (text.startsWith("]]", j)) {
        depth -= 1;
        j += 2;
        if (depth === 0) break;
      } else j += 1;
    }
    if (depth !== 0) break;
    const skipped = text[i - 1] === "#" || text.slice(i - 2, i) === "](";
    if (!skipped)
      refs.push({ start: i, end: j, title: text.slice(i + 2, j - 2) });
    i = j;
  }
  return refs;
};

// Every title a reference names, nested ones included.
export const pageRefTitles = (markdown: string): string[] => {
  const titles = new Set<string>();
  const collect = (text: string): void => {
    for (const ref of outermostRefs(text)) {
      titles.add(ref.title);
      collect(ref.title);
    }
  };
  outsideCode(markdown, (text) => {
    collect(text);
    return text;
  });
  return [...titles];
};

// Backslash escapes keep the title literal as link text.
const escapeMarkdown = (text: string): string =>
  text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

export const linkPageRefs = (
  markdown: string,
  hrefOf: (title: string) => string | undefined,
): string => {
  const link = (text: string): string => {
    let result = "";
    let end = 0;
    for (const ref of outermostRefs(text)) {
      const href = hrefOf(ref.title);
      result += text.slice(end, ref.start);
      result += href
        ? `[${escapeMarkdown(ref.title)}](<${href}>)`
        : `[[${link(ref.title)}]]`;
      end = ref.end;
    }
    return result + text.slice(end);
  };
  return outsideCode(markdown, link);
};

// An Obsidian wikilink: `[[target]]`, `[[target#heading]]`, `[[target|alias]]`.
// Embeds (`![[…]]`) are left to the image rendering.
const WIKILINK =
  /(!?)\[\[([^[\]|#^\n]+)(?:[#^][^[\]|\n]*)?(?:\|([^[\]\n]+))?\]\]/g;

// The frontmatter is metadata; its wikilinks are not part of the body.
const FRONTMATTER = /^---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/;

// The note a wikilink targets, as written, without the `.md` extension.
const wikilinkTarget = (target: string): string =>
  target.trim().replace(/\.md$/i, "");

const inBody = (
  markdown: string,
  rewrite: (text: string) => string,
): string => {
  const frontmatter = FRONTMATTER.exec(markdown)?.[0] ?? "";
  return frontmatter + outsideCode(markdown.slice(frontmatter.length), rewrite);
};

// Every note a wikilink of the body targets.
export const wikilinkTargets = (markdown: string): string[] => {
  const targets = new Set<string>();
  inBody(markdown, (text) => {
    for (const [, embed, target = ""] of text.matchAll(WIKILINK))
      if (!embed) targets.add(wikilinkTarget(target));
    return text;
  });
  return [...targets];
};

export const linkWikilinks = (
  markdown: string,
  hrefOf: (target: string) => string | undefined,
): string =>
  inBody(markdown, (text) => {
    let result = "";
    let end = 0;
    for (const match of text.matchAll(WIKILINK)) {
      const [link, embed, target = "", alias] = match;
      const href = embed ? undefined : hrefOf(wikilinkTarget(target));
      const label = alias?.trim() || wikilinkTarget(target);
      result += text.slice(end, match.index);
      result += href ? `[${escapeMarkdown(label)}](<${href}>)` : link;
      end = match.index + link.length;
    }
    return result + text.slice(end);
  });

// The note path, among `paths`, that an Obsidian wikilink target names: the
// exact path, or else the only path that ends with it. Ambiguous targets name
// none.
export const notePathOf = (
  target: string,
  paths: readonly string[],
): string | undefined => {
  const exact = `${target}.md`;
  if (paths.includes(exact)) return exact;
  const matches = paths.filter((path) => path.endsWith(`/${exact}`));
  return matches.length === 1 ? matches[0] : undefined;
};
