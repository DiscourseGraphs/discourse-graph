"use client";

import { useState } from "react";

type CopyResult = "copied" | { url: string } | null;

export const CopyPublicLink = (): React.ReactElement => {
  const [result, setResult] = useState<CopyResult>(null);

  const copyLink = async (): Promise<void> => {
    const { origin, pathname } = window.location;
    const url = origin + pathname;
    try {
      await navigator.clipboard.writeText(url);
      setResult("copied");
    } catch {
      setResult({ url });
    }
  };

  return (
    <div className="max-w-full sm:text-right">
      <button
        type="button"
        onClick={() => void copyLink()}
        className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-700"
      >
        Copy link
      </button>
      <p role="status" className="text-sm text-stone-600">
        {result === "copied"
          ? "Link copied."
          : result && "Copy the link below."}
      </p>
      {result && result !== "copied" && (
        <input
          aria-label="Public note link"
          className="mt-2 w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm"
          readOnly
          value={result.url}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
};
