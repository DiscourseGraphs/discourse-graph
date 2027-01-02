import { readFileSync } from "node:fs";
import { parse } from "dotenv";

export class SupabaseConfigurationError extends Error {
  constructor() {
    super("Supabase configuration unavailable");
  }
}

const readSettings = (path: string): Record<string, string> => {
  try {
    return parse(readFileSync(/* turbopackIgnore: true */ path));
  } catch {
    // Never send the local filesystem path to an API caller.
    throw new SupabaseConfigurationError();
  }
};

export const getSupabaseSettings = () => {
  // eslint-disable-next-line turboPlugin/no-undeclared-env-vars -- Next derives this path from SUPABASE_USE_DB at startup.
  const path = process.env.DG_SUPABASE_SETTINGS_FILE;
  // This file belongs to the local runtime. Never package it or fall back
  // to a different project's shell credentials while setup is running.
  const source = path ? readSettings(path) : process.env;
  return {
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: source.SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_ANON_KEY: source.SUPABASE_ANON_KEY,
  };
};
