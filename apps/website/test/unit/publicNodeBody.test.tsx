import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { NodeBody } from "../../app/id/[id]/NodeBody";

const render = (contentType: string, text: string): string =>
  renderToStaticMarkup(
    <NodeBody contents={[{ content_type: contentType, text }]} />,
  );

it("renders stored Markdown and GitHub table and task syntax", () => {
  const html = render(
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

it("omits leading Obsidian properties and escapes raw HTML", () => {
  const html = render(
    "text/obsidian+markdown",
    "---\r\nproperty: hidden\r\n---\r\n**hello** <b>literal</b>",
  );
  expect(html).toContain("<strong>hello</strong>");
  expect(html).toContain("&lt;b&gt;");
  expect(html).not.toContain("property");
});

it("preserves plain text and shows the empty state for unknown content", () => {
  expect(render("text/plain", "**literal**")).toContain("**literal**");
  expect(render("application/json", "{}")).toContain(
    "No note content to display.",
  );
  expect(render("text/plain", " \n ")).toContain("No note content to display.");
  expect(
    render("text/obsidian+markdown", "---\nstatus: draft\n---\n"),
  ).toContain("No note content to display.");
});

it("omits the outline for short notes", () => {
  const html = render("text/markdown", "# First\n\n## Second");
  expect(html).not.toContain("On this note");
  expect(html).not.toContain("note-section-");
});

it("shows the empty state when Markdown has no visible content", () => {
  for (const source of ["&nbsp;", "#", "```\n```"])
    expect(render("text/markdown", source)).toContain(
      "No note content to display.",
    );
  expect(render("text/markdown", "---")).toContain("<hr");
});

it("links displayed headings to distinct targets without counting fenced code", () => {
  const html = render(
    "text/roam+markdown",
    [
      "## **Results**",
      "Results\n-------",
      "### [Notes](https://example.com) &amp; `<tag>`",
      "```md\n<h2>not a heading</h2>\n```",
    ].join("\n\n"),
  );
  expect(html).toContain("<details ");
  expect(html).not.toContain("<details open");
  expect(html).toContain('id="note-section-1" tabindex="-1"><strong>Results');
  expect(html).toContain('id="note-section-2" tabindex="-1">Results');
  expect(html).toMatch(
    /href="#note-section-3"[^>]*>Notes &amp; &lt;tag&gt;<\/a>/,
  );
  expect(html).not.toContain("note-section-4");
});

it("preserves the body and thematic break after empty Obsidian properties", () => {
  const html = render("text/obsidian+markdown", "---\n---\nBody\n\n---\nNext");
  expect(html).toContain("<p>Body</p>");
  expect(html).toContain("<hr");
  expect(html).toContain("<p>Next</p>");
});

it.each(["\n", "\r\n", "\r"])(
  "preserves the body after padded Obsidian fences with %j line endings",
  (eol) => {
    const html = render(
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
  (type) => {
    const html = render(
      type,
      '![**Local** &amp; file](figures/local.png "Local figure") and ![Remote][figure]\n\n[figure]: https://example.org/remote.png',
    );
    expect(html).toContain("<p>Local &amp; file and Remote</p>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain(".png");
  },
);
