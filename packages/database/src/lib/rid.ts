// Functions to express a pair of spaceUri, sourceLocalId as a single string, and back.
// We're following https://github.com/BlockScience/rid-lib:
// Either a Web URL, with the last segment as the sourceLocalId;
// OR the format `orn:<platform>.<subtype>:<source identifier>/<sourceLocalId>`
// With the assumption that the sourceUri has the form <platform>:<source identifier>

export const isRid = (value: string): boolean =>
  value.startsWith("https://") || value.startsWith("orn:");

export const spaceUriAndLocalIdToRid = (
  spaceUri: string,
  localId: string,
  subtype: string,
): string => {
  // Both RID forms use `/` as the sourceLocalId delimiter, so callers must pass
  // slash-free localIds (or pre-encode them) for ridToSpaceUriAndLocalId to
  // round-trip the original pair.
  if (spaceUri.startsWith("http")) return `${spaceUri}/${localId}`;
  const parts = spaceUri.split(":");
  if (parts.length === 2)
    return `orn:${parts[0]}.${subtype}:${parts[1]}/${localId}`;
  throw new Error("Unrecognized spaceUri");
};

export const ridToSpaceUriAndLocalId = (
  rid: string,
): { spaceUri: string; sourceLocalId: string } => {
  const m = rid.match(/^orn:(\w+)\.(\w+):(.*)\/([^/]+)$/);
  if (m) {
    return { spaceUri: `${m[1]}:${m[3]}`, sourceLocalId: m[4]! };
  }
  const m2 = rid.match(/^orn:(\w+):(.*)\/([^/]+)$/);
  if (m2) {
    return { spaceUri: `${m2[1]}:${m2[2]}`, sourceLocalId: m2[3]! };
  }
  const parts = rid.split("/");
  const sourceLocalId = parts.pop()!;
  return { spaceUri: parts.join("/"), sourceLocalId };
};

const ROAM_SPACE_URI = /^https:\/\/roamresearch\.com\/#\/app\/[^/]+$/;

const isSpaceUri = (value: string): boolean => {
  if (!value.startsWith("https://"))
    return /^\w+:[^/]/.test(value) && !value.startsWith("orn:");
  if (!URL.canParse(value)) return false;
  return (
    new URL(value).host !== "roamresearch.com" || ROAM_SPACE_URI.test(value)
  );
};

// ridToSpaceUriAndLocalId never throws on a malformed rid, so check the parts it returns.
export const isWellFormedRid = (value: string): boolean => {
  // Postgres text can't hold a null character, so a lookup would error instead of missing.
  if (!isRid(value) || value.includes("\0")) return false;
  const { spaceUri, sourceLocalId } = ridToSpaceUriAndLocalId(value);
  // The decoder reads "orn:https://..." as a Web space.
  if (value.startsWith("orn:") && spaceUri.startsWith("https://")) return false;
  return sourceLocalId.trim() !== "" && isSpaceUri(spaceUri);
};
