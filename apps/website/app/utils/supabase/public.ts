import { createClient } from "@supabase/supabase-js";
import { envContents } from "@repo/database/dbDotEnv";
import type { Database } from "@repo/database/dbTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { createClient as createServerClient } from "~/utils/supabase/server";

export const publicSupabaseConfig = (): {
  supabaseUrl: string;
  publishableKey: string;
} => {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = envContents();
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)
    throw new Error("Missing public Supabase configuration");
  return {
    supabaseUrl: SUPABASE_URL,
    publishableKey: SUPABASE_PUBLISHABLE_KEY,
  };
};

// Public pages and their linked data read as an anonymous visitor, without
// the reader's session: a public link must show the same thing to everyone.
export const createPublicClient = (): DGSupabaseClient => {
  const { supabaseUrl, publishableKey } = publicSupabaseConfig();
  return createClient<Database>(supabaseUrl, publishableKey);
};

// A client that reads as the visitor: signed in, or else anonymous. Cross-origin
// requests carry no cookies, so they always read anonymously.
export const visitorClient = (): Promise<DGSupabaseClient> =>
  createServerClient();

const hasRows = (response: {
  data: unknown[] | null;
  error: unknown;
}): boolean => !response.error && (response.data?.length ?? 0) > 0;

// Whether the visitor may list the space's nodes: when it is published to
// everyone at `reader` level or above, or when the visitor or one of their
// groups has any access to it. A public grant of single nodes (`partial` for
// everyone) does not count: those nodes are shareable, not listable.
export const canListSpace = async ({
  supabase,
  spaceId,
}: {
  supabase: DGSupabaseClient;
  spaceId: number;
}): Promise<boolean> => {
  const [everyone, identities] = await Promise.all([
    supabase.rpc("everyone_uid"),
    supabase.rpc("my_identity_accounts"),
  ]);
  if (everyone.error || identities.error) return false;
  // Rows are visible from `reader` up, so a visible row of one of the
  // visitor's own accounts grants `reader` or `editor`.
  const spaceAccess = await supabase
    .from("SpaceAccess")
    .select("account_uid, permissions")
    .eq("space_id", spaceId)
    .in("account_uid", [everyone.data, ...identities.data]);
  if (
    spaceAccess.data?.some(
      (row) =>
        row.account_uid !== everyone.data || row.permissions !== "partial",
    )
  )
    return true;
  if (!identities.data.length) return false;
  // `partial` members cannot see SpaceAccess rows, but can see their own
  // node grants.
  return hasRows(
    await supabase
      .from("ResourceAccess")
      .select("account_uid")
      .eq("space_id", spaceId)
      .in("account_uid", identities.data)
      .limit(1),
  );
};
