import { NextResponse, NextRequest } from "next/server";
import type { PostgrestSingleResponse } from "@supabase/supabase-js";

import { createClient } from "~/utils/supabase/server";
import { getOrCreateEntity } from "~/utils/supabase/dbUtils";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import {
  createApiResponse,
  handleRouteError,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import { contentInputValidation } from "~/utils/supabase/validators";
import type { Tables, TablesInsert } from "@repo/database/dbTypes";

type ContentDataInput = TablesInsert<"Content">;
type ContentRecord = Tables<"Content">;

const processAndUpsertContentEntry = async (
  data: ContentDataInput,
): Promise<PostgrestSingleResponse<ContentRecord>> => {
  const error = contentInputValidation(data);
  if (error !== null) return asPostgrestFailure(error, "invalid");

  const supabase = await createClient();

  // If no solid matchCriteria for a "get", getOrCreateEntity will likely proceed to "create".
  // If there are unique constraints other than (space_id, source_local_id), it will handle race conditions.

  const result = await getOrCreateEntity({
    supabase,
    tableName: "Content",
    insertData: data,
    uniqueOn: ["space_id", "source_local_id"],
  });

  return result;
};

export const POST = async (request: NextRequest): Promise<NextResponse> => {
  try {
    const body = (await request.json()) as ContentDataInput;
    const result = await processAndUpsertContentEntry(body);
    return createApiResponse(request, result);
  } catch (e: unknown) {
    return handleRouteError(request, e, "/api/supabase/content");
  }
};

export const OPTIONS = defaultOptionsHandler;
