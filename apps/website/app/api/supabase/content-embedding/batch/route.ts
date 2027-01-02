import { NextResponse, NextRequest } from "next/server";
import type { PostgrestResponse } from "@supabase/supabase-js";

import { createClient } from "~/utils/supabase/server";
import { asPostgrestFailure } from "@repo/database/lib/contextFunctions";
import {
  createApiResponse,
  handleRouteError,
  defaultOptionsHandler,
} from "~/utils/supabase/apiUtils";
import { processAndInsertBatch } from "~/utils/supabase/dbUtils";
import {
  type ContentEmbeddingVecTables,
  type ContentEmbeddingVecTablesInsert,
  KNOWN_EMBEDDING_TABLES,
  embeddingInputProcessing,
  embeddingOutputProcessing,
} from "~/utils/supabase/validators";

const DEFAULT_MODEL = "openai_text_embedding_3_small_1536";

const batchInsertEmbeddingsProcess = async (
  supabase: Awaited<ReturnType<typeof createClient>>,
  embeddingItems: ContentEmbeddingVecTablesInsert[],
): Promise<PostgrestResponse<ContentEmbeddingVecTables>> => {
  // groupBy is node21 only, this was implemented in node20. Group by model, by hand.
  // Note: This means that later index values may be totally wrong.
  // Note2: The key is a ModelName, but I cannot use an enum as a key.
  const byModel: { [key: string]: ContentEmbeddingVecTablesInsert[] } = {};
  try {
    embeddingItems.reduce((acc, item) => {
      const model = item?.model || DEFAULT_MODEL;
      if (acc[model] === undefined) {
        acc[model] = [];
      }
      acc[model].push(item);
      return acc;
    }, byModel);
  } catch (error) {
    if (error instanceof Error) {
      return asPostgrestFailure(error.message, "exception");
    }
    throw error;
  }

  const globalResults: ContentEmbeddingVecTables[] = [];
  const partialErrors: string[] = [];
  let created = false,
    count = 0,
    has_400 = false;
  for (const modelName of Object.keys(byModel)) {
    const embeddingItemsSet = byModel[modelName];
    if (embeddingItemsSet === undefined) continue;
    const tableData = KNOWN_EMBEDDING_TABLES[modelName];
    if (tableData === undefined) continue;
    const { tableName } = tableData;
    const results = await processAndInsertBatch({
      supabase,
      items: embeddingItemsSet,
      tableName,
      inputProcessor: embeddingInputProcessing,
      outputProcessor: embeddingOutputProcessing,
    });
    if (results.data) {
      count += results.data.length;
      globalResults.push(...results.data);
      created = created || results.status === 201;
    } else {
      partialErrors.push(results.error.message);
      if (results.status === 400) has_400 = true;
    }
  }
  if (count > 0) {
    if (partialErrors.length > 0) {
      return {
        data: globalResults,
        error: null,
        success: true,
        status: has_400 ? 400 : 500,
        count,
        statusText: partialErrors.join("; "),
      };
    } else
      return {
        data: globalResults,
        error: null,
        success: true,
        status: created ? 201 : 200,
        count,
        statusText: created ? "created" : "success",
      };
  } else {
    return asPostgrestFailure(
      partialErrors.join("; "),
      "multiple",
      has_400 ? 400 : 500,
    );
  }
};

export const POST = async (request: NextRequest): Promise<NextResponse> => {
  try {
    const body = (await request.json()) as ContentEmbeddingVecTablesInsert[];
    if (!Array.isArray(body)) {
      return createApiResponse(
        request,
        asPostgrestFailure(
          "Request body must be an array of embedding items.",
          "empty",
        ),
      );
    }

    const supabase = await createClient();
    const result = await batchInsertEmbeddingsProcess(supabase, body);

    return createApiResponse(request, result);
  } catch (e: unknown) {
    return handleRouteError(
      request,
      e,
      `/api/supabase/content-embedding/batch`,
    );
  }
};

export const OPTIONS = defaultOptionsHandler;
