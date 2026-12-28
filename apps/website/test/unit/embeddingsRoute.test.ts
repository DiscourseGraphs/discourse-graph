import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());

vi.mock("openai", () => ({
  default: class {
    embeddings = { create };
  },
}));

const postEmbedding = async (body: unknown): Promise<Response> => {
  const { POST } = await import("~/api/embeddings/openai/small/route");
  return POST(
    new NextRequest("http://localhost/api/embeddings/openai/small", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
};

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  create.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("returns the OpenAI response unchanged on success", async () => {
  const openAIResponse = {
    object: "list",
    model: "text-embedding-3-small",
    data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }],
    usage: { prompt_tokens: 1, total_tokens: 1 },
  };
  create.mockResolvedValue(openAIResponse);

  const response = await postEmbedding({ input: ["query"] });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(openAIResponse);
  expect(create).toHaveBeenCalledWith({
    model: "text-embedding-3-small",
    input: ["query"],
    dimensions: undefined,
    encoding_format: "float",
  });
});

it("returns a 500 when OpenAI fails", async () => {
  create.mockRejectedValue(new Error("OpenAI is down"));

  const response = await postEmbedding({ input: "query" });

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "Failed to generate embeddings.",
    details: "Internal server error",
  });
});
