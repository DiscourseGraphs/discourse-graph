import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@repo/database/dbTypes";
import type { getSupabaseSettings } from "./settings";

// Pass the selected public pair from the server instead of embedding
// the build machine's environment in the browser bundle.
export const createClient = ({
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
}: ReturnType<typeof getSupabaseSettings>) => {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)
    throw new Error("Configuration error: supabase variables not configured.");
  return createBrowserClient<Database, "public">(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
  );
};
