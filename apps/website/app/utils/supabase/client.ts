import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@repo/database/dbTypes";
import type { getSupabaseSettings } from "./settings";

// Pass the selected public pair from the server instead of embedding
// the build machine's environment in the browser bundle.
export const createClient = ({
  SUPABASE_URL: supabaseUrl,
  SUPABASE_PUBLISHABLE_KEY: supabaseKey,
}: ReturnType<typeof getSupabaseSettings>) => {
  if (!supabaseUrl || !supabaseKey)
    throw new Error("Configuration error: supabase variables not configured.");
  return createBrowserClient<Database, "public">(supabaseUrl, supabaseKey);
};
