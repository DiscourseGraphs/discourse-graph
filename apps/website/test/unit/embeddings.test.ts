import { afterEach, beforeEach, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());

vi.mock("openai", () => ({
  default: class {
    embeddings = { create };
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});

afterEach(() => {
  create.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("throws when OpenAI fails", async () => {
  create.mockRejectedValue(new Error("OpenAI is down"));
  const { createEmbeddings } = await import("~/utils/llm/embeddings");

  await expect(
    createEmbeddings({ model: "text-embedding-3-small", input: "query" }),
  ).rejects.toThrow("OpenAI is down");
});
