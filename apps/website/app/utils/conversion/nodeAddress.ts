import { spaceUriAndLocalIdToRid } from "@repo/database/lib/rid";

// A node is addressed by its RID under `/id/`, a space by its URL under
// `/space/`, each encoded as one path segment. The address is the web page;
// `<address>/data` is the JSON-LD, and `<address>/data#it` names the node or
// space itself. A node's `<address>/content` is its body alone.

// The one spelling of a value as a path segment. Other spellings redirect to it,
// so that each node has a single IRI.
export const canonicalSegment = (value: string): string =>
  encodeURIComponent(value);

// Next keeps encoded delimiters such as %2F in dynamic params, so a value that
// starts with an encoded URI scheme arrives still encoded.
export const valueFromParam = (param: string): string | undefined => {
  if (!/^[a-z][a-z0-9+.-]*%3a/i.test(param)) return param;
  try {
    return decodeURIComponent(param);
  } catch {
    return undefined;
  }
};

// Node types use the `schema` RID subtype, other nodes `note`, as the plugins do.
// The subtype only shows in non-URL RIDs (Obsidian).
export const ridOfConcept = ({
  spaceUrl,
  localId,
  isSchema,
}: {
  spaceUrl: string;
  localId: string;
  isSchema: boolean;
}): string =>
  spaceUriAndLocalIdToRid(spaceUrl, localId, isSchema ? "schema" : "note");

export const nodePath = (rid: string): string => `/id/${canonicalSegment(rid)}`;

export const nodeDataPath = (rid: string): string => `${nodePath(rid)}/data`;

export const nodeDataUrl = ({
  origin,
  rid,
}: {
  origin: string;
  rid: string;
}): string => `${origin}${nodeDataPath(rid)}`;

export const nodeIri = (args: { origin: string; rid: string }): string =>
  `${nodeDataUrl(args)}#it`;

export const nodeContentUrl = ({
  origin,
  rid,
}: {
  origin: string;
  rid: string;
}): string => `${origin}${nodePath(rid)}/content`;

export const spacePath = (spaceUrl: string): string =>
  `/space/${canonicalSegment(spaceUrl)}`;

export const spaceDataUrl = ({
  origin,
  spaceUrl,
}: {
  origin: string;
  spaceUrl: string;
}): string => `${origin}${spacePath(spaceUrl)}/data`;

export const spaceIri = (args: { origin: string; spaceUrl: string }): string =>
  `${spaceDataUrl(args)}#it`;
