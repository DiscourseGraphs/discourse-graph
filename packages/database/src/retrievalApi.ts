import { z } from "zod";
import { isWellFormedRid } from "./lib/rid";

const ridSchema = z
  .string()
  .refine(isWellFormedRid, "Must be a node or type rid");

// MCP tool inputs use `.shape`, which drops object-level refinements.
export const getNodeInputSchema = z.object({ rid: ridSchema }).strict();

export const searchNodesInputSchema = z
  .object({
    query: z
      .string()
      .refine((query) => query.trim().length > 0, "Query must not be blank"),
    types: z.array(ridSchema).min(1).optional(),
    limit: z.number().int().min(1).max(30).default(10),
  })
  .strict();

export const getNodeTypesInputSchema = z.object({}).strict();

export const getDiscourseContextInputSchema = z
  .object({ rid: ridSchema })
  .strict();

export type GetNodeInput = z.infer<typeof getNodeInputSchema>;
export type SearchNodesInput = z.infer<typeof searchNodesInputSchema>;
export type GetNodeTypesInput = z.infer<typeof getNodeTypesInputSchema>;
export type GetDiscourseContextInput = z.infer<
  typeof getDiscourseContextInputSchema
>;

// Not strict: installed MCPs must still parse fields added to /api/internal/v1 later.
export const getNodeTypesOutputSchema = z.object({
  nodeTypes: z.array(z.object({ rid: z.string(), name: z.string() })),
});

export type GetNodeTypesOutput = z.infer<typeof getNodeTypesOutputSchema>;

export const retrievalErrorCodeSchema = z.enum([
  "unauthenticated",
  "not_found",
  "content_unavailable",
  "invalid_request",
  "result_too_large",
  "dependency_error",
]);

export type RetrievalErrorCode = z.infer<typeof retrievalErrorCodeSchema>;

export const RETRIEVAL_ERROR_HTTP_STATUS = {
  unauthenticated: 401,
  not_found: 404,
  content_unavailable: 409,
  invalid_request: 422,
  result_too_large: 422,
  dependency_error: 503,
} as const satisfies Record<RetrievalErrorCode, number>;

export type RetrievalError = { code: RetrievalErrorCode; message: string };

export type RetrievalResponse<T> =
  | { requestId: string; data: T; error?: never }
  | { requestId: string; error: RetrievalError; data?: never };

// Not the enum: installed MCPs must still parse error codes added to /api/internal/v1 later.
export const retrievalErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
});

export const retrievalResponseSchema = <T extends z.ZodTypeAny>(
  dataSchema: T,
): z.ZodUnion<
  [
    z.ZodObject<{
      requestId: z.ZodString;
      data: T;
      error: z.ZodOptional<z.ZodNever>;
    }>,
    z.ZodObject<{
      requestId: z.ZodString;
      error: typeof retrievalErrorSchema;
      data: z.ZodOptional<z.ZodNever>;
    }>,
  ]
> =>
  z.union([
    z.object({
      requestId: z.string(),
      data: dataSchema,
      error: z.never().optional(),
    }),
    z.object({
      requestId: z.string(),
      error: retrievalErrorSchema,
      data: z.never().optional(),
    }),
  ]);
