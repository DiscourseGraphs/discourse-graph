import { z } from "zod";

const ORN_RID = /^orn:\w+\.\w+:[^/].*\/[^/]+$/;
const ROAM_RID = /^https:\/\/roamresearch\.com\/#\/app\/[^/]+\/[^/]+$/;

const isWellFormedRid = (value: string): boolean => {
  if (ORN_RID.test(value)) return true;
  if (!value.startsWith("https://") || !URL.canParse(value)) return false;
  const { host } = new URL(value);
  // A graph or page URL also ends in a segment, which would be read as the node's local id.
  if (host === "roamresearch.com") return ROAM_RID.test(value);
  const lastSlash = value.lastIndexOf("/");
  return (
    lastSlash >= "https://".length + host.length && lastSlash < value.length - 1
  );
};

// isRid only checks the prefix, and ridToSpaceUriAndLocalId never throws, so requests need this.
const ridSchema = z
  .string()
  .refine(isWellFormedRid, "Must be a node or type rid");

// Refinements stay on fields so each object's `.shape` can define an MCP tool input.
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

// What the API sends. Clients parse with retrievalResponseSchema, which accepts more.
export type RetrievalResponse<T> =
  | { requestId: string; data: T; error?: never }
  | { requestId: string; error: RetrievalError; data?: never };

// An installed MCP must survive additive /api/v1 changes, so parsing allows new fields and codes.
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
