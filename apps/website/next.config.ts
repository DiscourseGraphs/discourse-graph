import nextra from "nextra";
import type { NextConfig } from "next";
import type { RouteHas } from "next/dist/lib/load-custom-routes";
import { config } from "@repo/database/dbDotEnv";
import { DOCS_REDIRECTS } from "./docsRouteMap";

config();

// expose supabase credentials to the client
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY;
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_URL;

const withNextra = nextra({
  contentDirBasePath: "/docs",
  defaultShowCopyCode: true,
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The tutorial route reads the Obsidian docs at runtime to put them in its prompt.
  outputFileTracingIncludes: {
    "/api/obsidian/tutorial": ["./content/obsidian/**/*"],
  },
  async redirects() {
    return DOCS_REDIRECTS;
  },
  async rewrites() {
    function negotiateSchema(prefix: string) {
      return {
        source: `${prefix}`,
        has: [
          {
            type: "header",
            key: "accept",
            value: "(.*)(\\btext/turtle\\b|\\btext/\\*|\\*/\\*)(.*)",
          } as RouteHas,
        ],
        destination: `${prefix}.ttl`,
      };
    }
    return {
      beforeFiles: [
        negotiateSchema("/schema/dg_base"),
        negotiateSchema("/schema/dg_core"),
      ],
    };
  },

  turbopack: {
    resolveAlias: {
      "next-mdx-import-source-file": "./mdx-components.tsx",
    },
  },
  images: {
    qualities: [75, 85, 100],
  },
  async headers() {
    return [
      {
        source: "/id/:id",
        headers: [
          { key: "Content-Security-Policy", value: "img-src 'none'" },
          { key: "X-Robots-Tag", value: "noindex" },
        ],
      },
      {
        source: "/auth/token",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default withNextra(nextConfig);
