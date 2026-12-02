import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { DOCS_REDIRECTS } from "../../docsRouteMap";

it.each(DOCS_REDIRECTS)(
  "resolves $source to a docs page",
  ({ destination }) => {
    const path = new URL(destination, "https://discoursegraphs.com").pathname;
    const content = fileURLToPath(
      new URL(
        `../../content/${path.replace(/^\/docs\//, "")}`,
        import.meta.url,
      ),
    );
    const candidates = [".md", ".mdx", "/index.md", "/index.mdx"];
    expect(candidates.some((suffix) => existsSync(content + suffix))).toBe(
      true,
    );
  },
);
