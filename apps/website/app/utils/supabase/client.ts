import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@repo/database/dbTypes";
import type { getSupabaseSettings } from "./settings";

export const createClient = async () => {
  const response = await fetch("/api/supabase/env", { cache: "no-store" });
  if (!response.ok) throw new Error("Supabase configuration unavailable");
  const settings = (await response.json()) as ReturnType<
    typeof getSupabaseSettings
  >;
  const url = settings.SUPABASE_URL;
  const key = settings.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase configuration");
  return createBrowserClient<Database, "public">(url, key, {
    isSingleton: false,
  });
};
