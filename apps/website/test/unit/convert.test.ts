import { describe, it, expect } from "vitest";
import { convert, splitFrontmatter } from "../../app/utils/conversion/convert";

const NOTE = `---
nodeTypeId: node_G_B1s5HQk0MoI5JpI9Ui9
nodeInstanceId: 01a11c81
---
Some *body* text.`;

describe("splitFrontmatter", () => {
  it("separates a leading YAML block from the body", () => {
    expect(splitFrontmatter(NOTE)).toEqual({
      frontmatter:
        "nodeTypeId: node_G_B1s5HQk0MoI5JpI9Ui9\nnodeInstanceId: 01a11c81",
      body: "Some *body* text.",
    });
  });

  it("handles a frontmatter-only note", () => {
    expect(splitFrontmatter("---\na: 1\n---\n")).toEqual({
      frontmatter: "a: 1",
      body: "",
    });
    expect(splitFrontmatter("---\na: 1\n---")).toEqual({
      frontmatter: "a: 1",
      body: "",
    });
  });

  it("leaves text without leading frontmatter alone", () => {
    expect(splitFrontmatter("Intro\n---\na: 1\n---\n")).toEqual({
      body: "Intro\n---\na: 1\n---\n",
    });
  });
});

describe("convert", () => {
  it("renders Obsidian frontmatter as a YAML block", () => {
    expect(convert(NOTE, "obsidian", "html")).toBe(
      `<pre class="frontmatter"><code class="language-yaml">nodeTypeId: node_G_B1s5HQk0MoI5JpI9Ui9
nodeInstanceId: 01a11c81</code></pre>
<p>Some <em>body</em> text.</p>`,
    );
  });

  it("escapes markup inside the frontmatter and the body", () => {
    const html = convert(
      "---\nx: <script>\n---\n<script>alert(1)</script>",
      "obsidian",
      "html",
    );
    expect(html).toContain("x: &lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("drops dangerous link protocols", () => {
    expect(convert("[x](javascript:alert(1))", "roam", "html")).not.toContain(
      "javascript:",
    );
  });

  it("keeps the stored text for markdown formats", () => {
    expect(convert(NOTE, "obsidian", "markdown")).toBe(NOTE);
  });
});
