import { createClient } from "@supabase/supabase-js";
import type { Database } from "@repo/database/dbTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { spaceAnonUserEmail } from "@repo/database/lib/contextFunctions";

export const SPACE_PASSWORD = "abcdefgh";

export type TestSession = { accessToken: string; client: DGSupabaseClient };

export const signInPluginSession = async (
  spaceId: number,
): Promise<TestSession> => {
  const client = createClient<Database, "public">(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.signInWithPassword({
    email: spaceAnonUserEmail("Roam", spaceId),
    password: SPACE_PASSWORD,
  });
  if (error) throw new Error(`Sign-in failed: ${error.message}`);
  return { accessToken: data.session.access_token, client };
};

// Mirrors handOverSession in packages/database/features/step-definitions/stepdefs.ts.
export const handOverSession = async ({
  spaceId,
  label,
}: {
  spaceId: number;
  label: string;
}): Promise<TestSession> => {
  const { client } = await signInPluginSession(spaceId);
  const registered = await client.rpc("register_mcp_session", { label });
  if (registered.error)
    throw new Error(`Registration failed: ${registered.error.message}`);
  // The token names mcp_reader only once it is reissued after registration.
  const { data, error } = await client.auth.refreshSession();
  if (error || !data.session)
    throw new Error(`Refresh failed: ${error?.message}`);
  return { accessToken: data.session.access_token, client };
};
