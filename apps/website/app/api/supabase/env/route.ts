import { NextResponse } from "next/server";
import { getSupabaseSettings } from "~/utils/supabase/settings";
import { defaultOptionsHandler } from "~/utils/supabase/apiUtils";

export const GET = (): NextResponse => {
  try {
    const settings = getSupabaseSettings();
    if (settings.SUPABASE_URL && settings.SUPABASE_PUBLISHABLE_KEY) {
      return NextResponse.json(settings, {
        headers: { "Cache-Control": "no-store" },
      });
    }
  } catch {
    // The selected database file may still be generated during startup.
  }
  return new NextResponse("Supabase configuration unavailable", {
    status: 503,
    headers: { "Cache-Control": "no-store" },
  });
};

export const OPTIONS = defaultOptionsHandler;
