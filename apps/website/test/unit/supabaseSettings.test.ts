import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { createBrowserClient, createServerClient } from "@supabase/ssr";
import { envFilePath, getVariant } from "@repo/database/dbDotEnv";
import { createClient as browser } from "~/utils/supabase/client";
import { createClient as server } from "~/utils/supabase/server";
import { getSupabaseSettings } from "~/utils/supabase/settings";
import { proxy } from "../../proxy";

vi.mock("@repo/database/dbDotEnv", () => ({
  getVariant: vi.fn(),
  envFilePath: vi.fn(),
}));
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
});

it.each(["local", "branch"] as const)(
  "waits for the %s file and never mixes in shell credentials",
  async (variant) => {
    const dir = mkdtempSync(join(tmpdir(), "supabase-settings-"));
    try {
      vi.mocked(getVariant).mockReturnValue(variant);
      vi.stubEnv("SUPABASE_URL", "https://other.invalid");
      vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "other-key");
      vi.mocked(envFilePath).mockReturnValue(null);
      await expect(auth()).rejects.toThrow("Waiting for Supabase");
      await expect(server()).rejects.toThrow("Waiting for Supabase");
      expect(createServerClient).not.toHaveBeenCalled();

      const path = join(dir, ".env." + variant);
      const url = "https://selected.invalid";
      writeFileSync(
        path,
        "SUPABASE_URL=" +
          url +
          "\nSUPABASE_PUBLISHABLE_KEY=selected-key\nPRIVATE=secret",
      );
      vi.mocked(envFilePath).mockReturnValue(path);
      for (const key of ["other-key", "", undefined]) {
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", key);
        await auth();
        await server();
        const settings = getSupabaseSettings();
        expect(settings).toEqual({
          SUPABASE_URL: url,
          SUPABASE_PUBLISHABLE_KEY: "selected-key",
        });
        browser(settings);
        expect(createBrowserClient).toHaveBeenCalledWith(url, "selected-key");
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
  vi.mocked(getVariant).mockReturnValue("implicit");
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
  expect(envFilePath).not.toHaveBeenCalled();
});
