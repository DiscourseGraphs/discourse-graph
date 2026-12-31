import { describe, expect, it } from "vitest";
import { renderMarkdown } from "~/utils/conversion/convert";
import {
  linkPageRefs,
  linkWikilinks,
  notePathOf,
  pageRefTitles,
  wikilinkTargets,
} from "~/utils/conversion/pageRefs";

const pages: Record<string, string> = {
  "Some claim": "https://example.org/id/claim",
  "[[CLM]] - nested claim": "https://example.org/id/nested",
};
const hrefOf = (title: string): string | undefined => pages[title];

describe("pageRefTitles", () => {
  it("collects outer and nested titles", () => {
    expect(
      pageRefTitles("- see [[Some claim]] and [[[[CLM]] - nested claim]]"),
    ).toEqual(["Some claim", "[[CLM]] - nested claim", "CLM"]);
  });

  it("ignores code, tags and alias targets", () => {
    expect(
      pageRefTitles(
        "`[[in code]]` #[[tag]] [alias]([[target]])\n```\n[[fenced]]\n```",
      ),
    ).toEqual([]);
  });
});

describe("linkPageRefs", () => {
  it("links references to known nodes and leaves the rest", () => {
    expect(linkPageRefs("see [[Some claim]] and [[Other]]", hrefOf)).toBe(
      "see [Some claim](<https://example.org/id/claim>) and [[Other]]",
    );
  });

  it("links the outermost reference that names a node", () => {
    const html = renderMarkdown(
      linkPageRefs("[[[[CLM]] - nested claim]]", hrefOf),
    );
    expect(html).toBe(
      '<p><a href="https://example.org/id/nested">[[CLM]] - nested claim</a></p>',
    );
  });

  it("falls back to inner references", () => {
    expect(linkPageRefs("[[[[Some claim]] - draft]]", hrefOf)).toBe(
      "[[[Some claim](<https://example.org/id/claim>) - draft]]",
    );
  });

  it("leaves code and unbalanced brackets alone", () => {
    const text = "`[[Some claim]]` and [[Some claim";
    expect(linkPageRefs(text, hrefOf)).toBe(text);
  });
});

const note = `---
related: "[[In frontmatter]]"
---
See [[Claims/A claim|the claim]], [[Other#Section]] and [[Missing]].
![[image.png]] \`[[In code]]\`
`;

describe("wikilinkTargets", () => {
  it("collects body targets, without headings, embeds, code or frontmatter", () => {
    expect(wikilinkTargets(note)).toEqual([
      "Claims/A claim",
      "Other",
      "Missing",
    ]);
  });

  it("drops the .md extension", () => {
    expect(wikilinkTargets("[[A claim.md]]")).toEqual(["A claim"]);
  });
});

describe("linkWikilinks", () => {
  it("links known targets, keeping the alias as link text", () => {
    const hrefs: Record<string, string> = {
      "Claims/A claim": "https://example.org/id/a",
      Other: "https://example.org/id/o",
    };
    const linked = linkWikilinks(note, (target) => hrefs[target]);
    expect(linked).toContain('related: "[[In frontmatter]]"');
    expect(linked).toContain(
      "See [the claim](<https://example.org/id/a>), [Other](<https://example.org/id/o>) and [[Missing]].",
    );
    expect(linked).toContain("![[image.png]] `[[In code]]`");
  });
});

describe("notePathOf", () => {
  const paths = ["A claim.md", "Claims/B claim.md", "x/Dup.md", "y/Dup.md"];

  it("prefers the exact path", () => {
    expect(notePathOf("A claim", paths)).toBe("A claim.md");
  });

  it("matches the only path ending with the target", () => {
    expect(notePathOf("B claim", paths)).toBe("Claims/B claim.md");
  });

  it("names nothing when the target is ambiguous or unknown", () => {
    expect(notePathOf("Dup", paths)).toBeUndefined();
    expect(notePathOf("laim", paths)).toBeUndefined();
  });
});
