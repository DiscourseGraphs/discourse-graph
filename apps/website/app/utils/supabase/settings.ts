import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { envFilePath, getVariant } from "@repo/database/dbDotEnv";
import { getSupabaseSettings as fromEnvironment } from "./environment";

export const getSupabaseSettings = (): ReturnType<typeof fromEnvironment> => {
  const variant = getVariant();
  if (variant === "implicit" || variant === "none") return fromEnvironment();

  // Database setup runs alongside Next. Never fall back to another project
  // from the shell while the selected file is still being generated.
  const path = envFilePath();
  if (!path) throw new Error("Waiting for Supabase configuration");
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = parse(readFileSync(path));
  return { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY };
};
