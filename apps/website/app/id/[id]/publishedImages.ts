type FileReference = { filepath: string; filehash: string };
export type ResolvePublishedImage = (
  locator: string,
  decodePath: boolean,
) => Promise<string | undefined>;

const rasterTypes = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

// Inline images are serialized in both the HTML and the React Server Component payload.
const maxInlineBytes = 1.5 * 1024 * 1024;

const decodeLocator = (locator: string): string => {
  try {
    return decodeURIComponent(locator);
  } catch {
    return locator;
  }
};

const downloadImage = async ({
  url,
  publishableKey,
  budget,
  signal,
}: {
  url: URL;
  publishableKey: string;
  budget: number;
  signal: AbortSignal;
}): Promise<{ src: string; size: number } | undefined> => {
  const response = await fetch(url, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${publishableKey}`,
    },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  const type = response.headers.get("content-type")?.split(";")[0] ?? "";
  if (
    !response.ok ||
    !response.body ||
    !rasterTypes.has(type) ||
    Number(response.headers.get("content-length")) > budget
  ) {
    await response.body?.cancel();
    return;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > budget) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  if (size === 0) return;
  return {
    src: `data:${type};base64,${Buffer.concat(chunks).toString("base64")}`,
    size,
  };
};

export const resolvePublishedImages = ({
  supabaseUrl,
  publishableKey,
  loadReferences,
}: {
  supabaseUrl: string;
  publishableKey: string;
  loadReferences: () => Promise<FileReference[]>;
}): ResolvePublishedImage => {
  let hashes: Map<string, string> | undefined;
  const images = new Map<string, Awaited<ReturnType<typeof downloadImage>>>();
  let signal: AbortSignal | undefined;
  let budget = maxInlineBytes;

  return async (locator, decodePath) => {
    if (budget === 0 || signal?.aborted) return;
    hashes ??= new Map(
      (await loadReferences()).map(({ filepath, filehash }) => [
        filepath,
        filehash,
      ]),
    );
    const hash =
      hashes.get(locator) ??
      (decodePath ? hashes.get(decodeLocator(locator)) : undefined);
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return;
    if (!images.has(hash)) {
      // Use the private bucket's RLS-protected object endpoint with anonymous credentials.
      const url = new URL(`/storage/v1/object/assets/${hash}`, supabaseUrl);
      const image = await downloadImage({
        url,
        publishableKey,
        budget,
        signal: (signal ??= AbortSignal.timeout(5_000)),
      }).catch(() => undefined);
      images.set(hash, image);
    }
    const image = images.get(hash);
    if (!image || image.size > budget) return;
    budget -= image.size;
    return image.src;
  };
};
