import { NextResponse, NextRequest } from "next/server";
import {
  createApiResponse,
  handleRouteError,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import {
  fetchOrCreateSpaceDirect,
  type SpaceCreationInput,
} from "@repo/database/lib/contextFunctions";

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@repo/database/dbTypes";
import {
  getSupabaseSettings,
  SupabaseConfigurationError,
} from "~/utils/supabase/settings";

// Never share a plugin session or another request's project on the server.
const createSpaceClient = () => {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = getSupabaseSettings();
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)
    throw new SupabaseConfigurationError();
  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
};

export const POST = async (request: NextRequest): Promise<NextResponse> => {
  try {
    const body = (await request.json()) as SpaceCreationInput;
    const result = await fetchOrCreateSpaceDirect(body, createSpaceClient);
    return createApiResponse(request, result);
  } catch (e: unknown) {
    return handleRouteError(request, e, "/api/supabase/space");
  }
};

export const OPTIONS = defaultOptionsHandler;
