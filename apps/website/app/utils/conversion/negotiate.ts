type MediaRange = { type: string; subtype: string; q: number };

const parseAccept = (accept: string): MediaRange[] =>
  accept
    .split(",")
    .map((part) => {
      const [range = "", ...params] = part.split(";").map((p) => p.trim());
      const [type = "", subtype = ""] = range.toLowerCase().split("/");
      const qParam = params.find((p) => /^q=/i.test(p));
      const q = qParam ? Number(qParam.substring(2)) : 1;
      return { type, subtype, q: Number.isFinite(q) ? q : 0 };
    })
    .filter(({ type, subtype }) => type && subtype);

// The quality the reader gives a media type: that of the most specific
// matching range (RFC 9110 §12.5.1), or 0 when none matches.
const qualityOf = (offer: string, ranges: MediaRange[]): number => {
  const [type, subtype] = offer.split("/");
  let best: { specificity: number; q: number } | undefined;
  for (const range of ranges) {
    const specificity =
      range.type === type && range.subtype === subtype
        ? 2
        : range.type === type && range.subtype === "*"
          ? 1
          : range.type === "*" && range.subtype === "*"
            ? 0
            : -1;
    if (specificity >= 0 && (!best || specificity > best.specificity))
      best = { specificity, q: range.q };
  }
  return best?.q ?? 0;
};

// Picks the offer the reader prefers; ties go to the earlier offer. A missing
// Accept header accepts anything. Undefined when no offer is acceptable.
export const negotiate = <Offer extends string>(
  accept: string | null,
  offers: readonly Offer[],
): Offer | undefined => {
  if (!accept?.trim()) return offers[0];
  const ranges = parseAccept(accept);
  let chosen: { offer: Offer; q: number } | undefined;
  for (const offer of offers) {
    const q = qualityOf(offer, ranges);
    if (q > 0 && (!chosen || q > chosen.q)) chosen = { offer, q };
  }
  return chosen?.offer;
};
