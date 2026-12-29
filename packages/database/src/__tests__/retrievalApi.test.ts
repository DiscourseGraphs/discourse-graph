import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { spaceUriAndLocalIdToRid } from "../lib/rid";
import {
  RETRIEVAL_ERROR_HTTP_STATUS,
  type RetrievalResponse,
  getDiscourseContextInputSchema,
  getNodeInputSchema,
  getNodeTypesInputSchema,
  getNodeTypesOutputSchema,
  retrievalErrorCodeSchema,
  retrievalResponseSchema,
  searchNodesInputSchema,
} from "../retrievalApi";

const obsidianRid = spaceUriAndLocalIdToRid(
  "obsidian:vault-a",
  "node-1",
  "note",
);
const roamRid = spaceUriAndLocalIdToRid(
  "https://roamresearch.com/#/app/research-graph",
  "roam-uid-1",
  "note",
);
const typeRid = spaceUriAndLocalIdToRid("obsidian:vault-a", "claim", "schema");

describe("rid inputs", () => {
  it.each([
    obsidianRid,
    roamRid,
    "orn:obsidian:vault-a/node-1",
    "https://example.org/space/node-1",
  ])("accepts %s", (rid) => {
    expect(getNodeInputSchema.safeParse({ rid }).success).toBe(true);
    expect(getDiscourseContextInputSchema.safeParse({ rid }).success).toBe(
      true,
    );
  });

  it.each([
    "",
    "orn:",
    "orn:obsidian.note:",
    "orn:obsidian.note:/node-1",
    "orn:obsidian.note:vault-a/",
    "orn:my-app.note:vault-a/node-1",
    "obsidian:vault-a/node-1",
    "orn:https://roamresearch.com/#/app/graph/uid",
    "orn:https.note://roamresearch.com/#/app/graph/uid",
    "https://",
    "https://roamresearch.com",
    "https://roamresearch.com/",
    "https://roamresearch.com/#/app/graph",
    "https://roamresearch.com/#/app/graph/",
    "https://roamresearch.com/#/app/graph/page/uid",
    "http://roamresearch.com/#/app/graph/uid",
    "not-a-rid",
  ])("rejects the malformed rid %j", (rid) => {
    expect(getNodeInputSchema.safeParse({ rid }).success).toBe(false);
    expect(getDiscourseContextInputSchema.safeParse({ rid }).success).toBe(
      false,
    );
  });

  it("rejects unknown keys", () => {
    expect(
      getNodeInputSchema.safeParse({ rid: obsidianRid, extra: 1 }).success,
    ).toBe(false);
  });
});

describe("searchNodesInputSchema", () => {
  it("defaults the limit to 10 and leaves types unset", () => {
    expect(searchNodesInputSchema.parse({ query: "claims" })).toEqual({
      query: "claims",
      limit: 10,
    });
  });

  it.each(["", "   ", "\n\t"])("rejects the blank query %j", (query) => {
    expect(searchNodesInputSchema.safeParse({ query }).success).toBe(false);
  });

  it("accepts a list of type rids", () => {
    expect(
      searchNodesInputSchema.safeParse({ query: "q", types: [typeRid] })
        .success,
    ).toBe(true);
  });

  it("rejects an explicitly empty type list", () => {
    expect(
      searchNodesInputSchema.safeParse({ query: "q", types: [] }).success,
    ).toBe(false);
  });

  it("rejects a malformed type rid", () => {
    expect(
      searchNodesInputSchema.safeParse({ query: "q", types: ["orn:"] }).success,
    ).toBe(false);
  });

  it.each([1, 30])("accepts the limit %d", (limit) => {
    expect(searchNodesInputSchema.parse({ query: "q", limit }).limit).toBe(
      limit,
    );
  });

  it.each([0, 31, -1, 2.5, "10"])("rejects the limit %j", (limit) => {
    expect(
      searchNodesInputSchema.safeParse({ query: "q", limit }).success,
    ).toBe(false);
  });

  it("rejects unknown keys", () => {
    expect(
      searchNodesInputSchema.safeParse({ query: "q", type: [typeRid] }).success,
    ).toBe(false);
  });
});

describe("getNodeTypesInputSchema", () => {
  it("accepts no input and rejects unknown keys", () => {
    expect(getNodeTypesInputSchema.safeParse({}).success).toBe(true);
    expect(getNodeTypesInputSchema.safeParse({ limit: 1 }).success).toBe(false);
  });
});

describe("RETRIEVAL_ERROR_HTTP_STATUS", () => {
  it("maps every error code to its Decision 8 status", () => {
    expect(RETRIEVAL_ERROR_HTTP_STATUS).toEqual({
      unauthenticated: 401,
      not_found: 404,
      content_unavailable: 409,
      invalid_request: 422,
      result_too_large: 422,
      dependency_error: 503,
    });
    expect(Object.keys(RETRIEVAL_ERROR_HTTP_STATUS).sort()).toEqual(
      [...retrievalErrorCodeSchema.options].sort(),
    );
  });
});

describe("RetrievalResponse", () => {
  it("does not type a response with both data and an error", () => {
    type Both = {
      requestId: string;
      data: number;
      error: { code: "not_found"; message: string };
    };
    expectTypeOf<Both>().not.toMatchTypeOf<RetrievalResponse<number>>();
  });
});

describe("retrievalResponseSchema", () => {
  const schema = retrievalResponseSchema(z.object({ count: z.number() }));

  it("accepts a success response", () => {
    expect(
      schema.safeParse({ requestId: "req-1", data: { count: 2 } }).success,
    ).toBe(true);
  });

  it("accepts an error response", () => {
    expect(
      schema.safeParse({
        requestId: "req-1",
        error: { code: "not_found", message: "Node not found" },
      }).success,
    ).toBe(true);
  });

  it("ignores fields added to the envelope or the error later", () => {
    expect(
      schema.parse({ requestId: "req-1", data: { count: 2 }, added: true }),
    ).toEqual({ requestId: "req-1", data: { count: 2 } });
    expect(
      schema.parse({
        requestId: "req-1",
        error: { code: "not_found", message: "Node not found", added: true },
        added: true,
      }),
    ).toEqual({
      requestId: "req-1",
      error: { code: "not_found", message: "Node not found" },
    });
  });

  it("accepts an error code added later", () => {
    expect(
      schema.safeParse({
        requestId: "req-1",
        error: { code: "rate_limited", message: "Try again later" },
      }).success,
    ).toBe(true);
  });

  it.each([
    {
      requestId: "req-1",
      data: { count: 0 },
      error: { code: "not_found", message: "Node not found" },
    },
    { data: { count: 2 } },
    { requestId: "req-1" },
  ])("rejects %j", (response) => {
    expect(schema.safeParse(response).success).toBe(false);
  });
});

describe("getNodeTypesOutputSchema", () => {
  it.each([
    { nodeTypes: [] },
    { nodeTypes: [{ rid: typeRid, name: "Claim" }] },
  ])("accepts %j", (output) => {
    expect(getNodeTypesOutputSchema.parse(output)).toEqual(output);
  });

  it("ignores fields added to the output or a node type later", () => {
    expect(
      getNodeTypesOutputSchema.parse({
        nodeTypes: [{ rid: typeRid, name: "Claim", added: true }],
        added: true,
      }),
    ).toEqual({ nodeTypes: [{ rid: typeRid, name: "Claim" }] });
  });

  it.each([
    {},
    { nodeTypes: [{ name: "Claim" }] },
    { nodeTypes: [{ rid: typeRid }] },
  ])("rejects %j", (output) => {
    expect(getNodeTypesOutputSchema.safeParse(output).success).toBe(false);
  });
});
