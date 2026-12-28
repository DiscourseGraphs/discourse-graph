import OpenAI from "openai";

const apiKey = process.env.OPENAI_API_KEY;

if (!apiKey) {
  console.error(
    "Missing OPENAI_API_KEY environment variable. The embeddings API will not function.",
  );
}

const openai = apiKey ? new OpenAI({ apiKey }) : null;

const OPENAI_REQUEST_TIMEOUT_MS = 30000;

export const createEmbeddings = async (
  options: OpenAI.EmbeddingCreateParams,
): Promise<OpenAI.CreateEmbeddingResponse> => {
  if (!openai) throw new Error("Embeddings service is not configured.");

  const embeddingsPromise = openai.embeddings.create(options);
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new Error("OpenAI API request timeout")),
      OPENAI_REQUEST_TIMEOUT_MS,
    ),
  );

  return Promise.race([embeddingsPromise, timeoutPromise]);
};
