import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

it("sets noindex only on the public node and space routes and preserves their image policy", async () => {
  vi.stubEnv("SUPABASE_USE_DB", "none");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", undefined);
  const { default: config } = await import("../../next.config");
  const rules = await config.headers?.();

  const noindexRules = rules?.filter(({ headers }) =>
    headers.some(({ key }) => key.toLowerCase() === "x-robots-tag"),
  );
  expect(noindexRules?.map(({ source }) => source)).toEqual([
    "/id/:id",
    "/space/:id",
  ]);
  for (const { headers } of noindexRules ?? []) {
    expect(headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex" });
    expect(headers).toContainEqual({
      key: "Content-Security-Policy",
      value: "img-src data:",
    });
  }
});
