import { createClient, isAuthSessionMissingError } from "@supabase/supabase-js";
import type { AuthError } from "@supabase/supabase-js";
import type { Database } from "@repo/database/dbTypes";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import { envContents } from "@repo/database/dbDotEnv";

export type BearerAuth =
  | { status: "authenticated"; client: DGSupabaseClient; userId: string }
  | { status: "unauthenticated" };

const readBearerToken = (request: Request): string | null =>
  request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

const TOKEN_REFUSAL_CODES = [
  "bad_jwt",
  "session_expired",
  "user_banned",
  "user_not_found",
];

// Not the HTTP status: a wrong publishable key can also return 401.
const isTokenRefusal = (error: AuthError): boolean =>
  isAuthSessionMissingError(error) ||
  TOKEN_REFUSAL_CODES.includes(error.code ?? "");

/** Throws when Supabase Auth can't check the token, so an outage isn't reported as a bad token. */
export const authenticateBearer = async (
  request: Request,
): Promise<BearerAuth> => {
  const token = readBearerToken(request);
  if (!token) return { status: "unauthenticated" };

  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = envContents();
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    throw new Error("Missing required Supabase environment variables");
  }

  const client: DGSupabaseClient = createClient<Database, "public">(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { headers: { Authorization: `Bearer ${token}` } },
    },
  );

  // Not getClaims: it may skip the Auth server, so a signed-out session's token would still pass.
  const { data, error } = await client.auth.getUser(token);
  if (error) {
    if (isTokenRefusal(error)) return { status: "unauthenticated" };
    throw error;
  }
  return { status: "authenticated", client, userId: data.user.id };
};
