import nextra from "nextra";
import type { NextConfig } from "next";
import type { RouteHas } from "next/dist/lib/load-custom-routes";
import { config, getVariant } from "@repo/database/dbDotEnv";
import { DOCS_REDIRECTS } from "./docsRouteMap";

config();

const variant = getVariant();
const useEnvironment = variant === "implicit" || variant === "none";
const withNextra = nextra({
  contentDirBasePath: "/docs",
  defaultShowCopyCode: true,
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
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
      // Keep the dynamic file reader out of environment-only deployments.
      // Read the values at request time so promoting a build cannot freeze them.
      ...(useEnvironment
        ? { "~/utils/supabase/settings": "./app/utils/supabase/environment.ts" }
        : {}),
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
