import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { DOCS_REDIRECTS } from "../../docsRouteMap";

const bothPlatforms = ["roam", "obsidian"];
const retiredUseCases = [
  [
    "literature-reviewing",
    "use-cases/synthesize-insights-from-literature",
    bothPlatforms,
  ],
  [
    "lab-notebooks",
    "use-cases/track-your-projects-and-experiments",
    bothPlatforms,
  ],
  [
    "research-roadmapping",
    "use-cases/track-your-projects-and-experiments",
    bothPlatforms,
  ],
  [
    "reading-clubs",
    "welcome/getting-started#use-cases-popular-discourse-graph-workflows",
    bothPlatforms,
  ],
  [
    "enhanced-zettelkasten",
    "use-cases/build-utilize-personal-knowledge-base",
    ["roam"],
  ],
] as const;

it.each(retiredUseCases)(
  "preserves both bookmark formats for %s",
  (slug, page, platforms) => {
    for (const platform of platforms) {
      const root = `/docs/${platform}`;
      const destination = `${root}/${page}`;
      for (const source of [`${root}/${slug}`, `${root}/use-cases/${slug}`]) {
        expect(DOCS_REDIRECTS).toContainEqual({
          source,
          destination,
          permanent: true,
        });
      }
    }
  },
);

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
