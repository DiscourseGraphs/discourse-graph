import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { createBrowserClient, createServerClient } from "@supabase/ssr";
import { GET } from "~/api/supabase/env/route";
import { POST } from "~/api/supabase/document/route";
import { createClient as browser } from "~/utils/supabase/client";
import { createClient as server } from "~/utils/supabase/server";
import { getSupabaseSettings } from "~/utils/supabase/settings";
import { POST as space } from "~/api/supabase/space/route";
import { POST as contentBatch } from "~/api/supabase/content/batch/route";
import { POST as embeddingBatch } from "~/api/supabase/content-embedding/batch/route";
import { proxy } from "../../proxy";

vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({}) }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: vi.fn(),
  createServerClient: vi.fn(() => ({
    auth: { getClaims: () => Promise.resolve({ data: null }) },
  })),
}));

const auth = () => proxy(new NextRequest("https://example.org/auth/group"));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["local", "branch"] as const)(
  "waits for the %s file and never mixes in shell credentials",
  async (variant) => {
    const dir = mkdtempSync(join(tmpdir(), "supabase-settings-"));
    try {
      vi.stubEnv("SUPABASE_USE_DB", variant);
      const path = join(dir, ".env." + variant);
      vi.stubEnv("GITHUB_TEST", "test");
      vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", undefined);
      vi.resetModules();
      await import("../../next.config");
      // eslint-disable-next-line turboPlugin/no-undeclared-env-vars -- Assert the derived Next setting, not a build input.
      expect(process.env.DG_SUPABASE_SETTINGS_FILE).toBe(
        join(process.cwd(), "../../packages/database", ".env." + variant),
      );
      vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", path);
      vi.stubGlobal(
        "fetch",
        vi.fn((url: string) => {
          expect(url).toBe("/api/supabase/env");
          return Promise.resolve(GET());
        }),
      );
      vi.stubEnv("SUPABASE_URL", "https://other.invalid");
      vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "other-key");
      await expect(browser()).rejects.toThrow(
        "Supabase configuration unavailable",
      );
      await expect(auth()).rejects.toThrow(
        "Supabase configuration unavailable",
      );
      await expect(server()).rejects.toThrow(
        "Supabase configuration unavailable",
      );
      expect(createServerClient).not.toHaveBeenCalled();

      const url = "https://selected.invalid";
      writeFileSync(
        path,
        "SUPABASE_URL=" +
          url +
          "\nSUPABASE_PUBLISHABLE_KEY=selected-key\nPRIVATE=secret",
      );
      expect(await GET().json()).toEqual({
        SUPABASE_URL: url,
        SUPABASE_PUBLISHABLE_KEY: "selected-key",
      });
      for (const key of ["other-key", "", undefined]) {
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", key);
        await auth();
        await server();
        const settings = getSupabaseSettings();
        expect(settings).toEqual({
          SUPABASE_URL: url,
          SUPABASE_PUBLISHABLE_KEY: "selected-key",
        });
        await browser();
        expect(createBrowserClient).toHaveBeenCalledWith(url, "selected-key", {
          isSingleton: false,
        });
      }
      expect(createServerClient).toHaveBeenCalledTimes(6);
      for (const [project, key] of vi.mocked(createServerClient).mock.calls) {
        expect([project, key]).toEqual([url, "selected-key"]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it("reads runtime values on each request and rejects incomplete pairs", async () => {
  vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", undefined);
  vi.stubEnv("SUPABASE_URL", "https://runtime.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
  await expect(auth()).rejects.toThrow("Configuration error");
  expect(createServerClient).not.toHaveBeenCalled();
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "runtime-key");
  await auth();
  expect(createServerClient).toHaveBeenCalledWith(
    "https://runtime.invalid",
    "runtime-key",
    expect.anything(),
  );
});

it("validates an invalid document before starting database access", async () => {
  vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", "missing-settings-file");
  const result = await POST(
    new NextRequest("https://example.org/api/supabase/document", {
      method: "POST",
      body: "{}",
    }),
  );
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({
    error: "Missing required author_id field.",
  });
  expect(createServerClient).not.toHaveBeenCalled();
});

it.each([contentBatch, embeddingBatch])(
  "rejects malformed batches before database access",
  async (post) => {
    vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", "missing-settings-file");
    const result = await post(
      new NextRequest("https://example.org/batch", {
        method: "POST",
        body: "{}",
      }),
    );
    expect(result.status).toBe(400);
    expect(await result.text()).toContain("must be an array");
    expect(createServerClient).not.toHaveBeenCalled();
  },
);

it("creates spaces only on the selected project, including after a file change", async () => {
  const dir = mkdtempSync(join(tmpdir(), "space-project-"));
  try {
    const path = join(dir, ".env.branch");
    vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", path);
    vi.stubEnv("SUPABASE_URL", "https://shell.invalid");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "shell-key");
    const send = vi.fn(() => Promise.resolve(Response.json({ id: 1 })));
    vi.stubGlobal("fetch", send);
    const request = () =>
      space(
        new NextRequest("https://example.org/space", {
          method: "POST",
          body: JSON.stringify({
            name: "test",
            platform: "Roam",
            url: "https://test.invalid",
            password: "test-only",
          }),
        }),
      );
    expect((await request()).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    for (const project of ["first", "second"]) {
      const url = "https://" + project + ".invalid";
      writeFileSync(
        path,
        "SUPABASE_URL=" + url + "\nSUPABASE_PUBLISHABLE_KEY=" + project,
      );
      expect((await request()).status).toBe(200);
      expect(send).toHaveBeenLastCalledWith(
        url + "/functions/v1/create-space",
        expect.anything(),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([contentBatch, embeddingBatch])(
  "reports unavailable settings separately from bad input",
  async (post) => {
    const request = () =>
      post(
        new NextRequest("https://example.org/batch", {
          method: "POST",
          body: "[]",
        }),
      );
    vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", "missing-settings-file");
    expect((await request()).status).toBe(503);
    vi.stubEnv("DG_SUPABASE_SETTINGS_FILE", undefined);
    vi.stubEnv("SUPABASE_URL", "https://selected.invalid");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
    expect((await request()).status).toBe(503);
    expect(createServerClient).not.toHaveBeenCalled();
  },
);
