import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  RETRIEVAL_ERROR_HTTP_STATUS,
  type GetNodeTypesOutput,
  type RetrievalError,
  type RetrievalResponse,
} from "@repo/database/retrievalApi";
import { listReadableNodeTypes } from "@repo/database/lib/sharedNodes";
import { authenticateBearer } from "~/utils/supabase/bearer";

type NodeTypesResponse = NextResponse<RetrievalResponse<GetNodeTypesOutput>>;

const errorResponse = (
  requestId: string,
  error: RetrievalError,
): NodeTypesResponse =>
  NextResponse.json(
    { requestId, error },
    {
      status: RETRIEVAL_ERROR_HTTP_STATUS[error.code],
      headers:
        error.code === "unauthenticated"
          ? { "WWW-Authenticate": "Bearer" }
          : undefined,
    },
  );

export const GET = async (request: Request): Promise<NodeTypesResponse> => {
  const requestId = randomUUID();
  try {
    const auth = await authenticateBearer(request);
    if (auth.status === "unauthenticated") {
      return errorResponse(requestId, {
        code: "unauthenticated",
        message: "Missing, invalid or expired session token",
      });
    }
    const types = await listReadableNodeTypes({ client: auth.client });
    return NextResponse.json({
      requestId,
      data: {
        nodeTypes: types.map(({ rid, label }) => ({ rid, name: label })),
      },
    });
  } catch {
    // The thrown error stays out of the log: it can carry database details.
    console.error("Retrieval API request failed", {
      requestId,
      operation: "get_node_types",
      code: "dependency_error",
    });
    return errorResponse(requestId, {
      code: "dependency_error",
      message: "Could not load node types",
    });
  }
};
