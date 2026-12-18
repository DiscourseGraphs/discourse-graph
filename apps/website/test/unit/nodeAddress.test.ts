import { describe, it, expect } from "vitest";
import {
  canonicalSegment,
  nodeContentUrl,
  nodeDataUrl,
  nodeIri,
  nodePath,
  ridOfConcept,
  spaceIri,
  spacePath,
  valueFromParam,
} from "../../app/utils/conversion/nodeAddress";

const ORIGIN = "https://discoursegraphs.com";
const ROAM_SPACE = "https://roamresearch.com/#/app/akamatsulab";
const ROAM_RID = `${ROAM_SPACE}/abc123XYZ`;
const OBSIDIAN_RID = "orn:obsidian.note:837541d3a06d1871/f00d-1234";

describe("valueFromParam", () => {
  it("decodes a fully encoded RID or space URL", () => {
    expect(valueFromParam(canonicalSegment(ROAM_RID))).toBe(ROAM_RID);
    expect(valueFromParam(canonicalSegment(OBSIDIAN_RID))).toBe(OBSIDIAN_RID);
    expect(valueFromParam(canonicalSegment("obsidian:837541d3a06d1871"))).toBe(
      "obsidian:837541d3a06d1871",
    );
  });

  it("keeps a value that Next already decoded", () => {
    expect(valueFromParam(OBSIDIAN_RID)).toBe(OBSIDIAN_RID);
  });

  it("rejects a malformed encoding", () => {
    expect(valueFromParam("https%3A%E0%A4%A")).toBeUndefined();
  });
});

describe("ridOfConcept", () => {
  it("builds a Roam RID from the graph URL", () => {
    expect(
      ridOfConcept({
        spaceUrl: ROAM_SPACE,
        localId: "abc123XYZ",
        isSchema: false,
      }),
    ).toBe(ROAM_RID);
  });

  it("uses the schema subtype for node types in Obsidian", () => {
    expect(
      ridOfConcept({
        spaceUrl: "obsidian:837541d3a06d1871",
        localId: "f00d-1234",
        isSchema: true,
      }),
    ).toBe("orn:obsidian.schema:837541d3a06d1871/f00d-1234");
  });
});

describe("addresses", () => {
  it("keeps the whole RID in one path segment", () => {
    const path = nodePath(ROAM_RID);
    expect(path.split("/")).toHaveLength(3);
    expect(valueFromParam(path.substring("/id/".length))).toBe(ROAM_RID);
  });

  it("names the node by its data document, and the body beside the page", () => {
    const page = `${ORIGIN}/id/${encodeURIComponent(OBSIDIAN_RID)}`;
    const args = { origin: ORIGIN, rid: OBSIDIAN_RID };
    expect(nodeDataUrl(args)).toBe(`${page}/data`);
    expect(nodeIri(args)).toBe(`${page}/data#it`);
    expect(nodeContentUrl(args)).toBe(`${page}/content`);
  });

  it("addresses a space by its encoded URL", () => {
    expect(spacePath(ROAM_SPACE)).toBe(
      `/space/${encodeURIComponent(ROAM_SPACE)}`,
    );
    expect(spaceIri({ origin: ORIGIN, spaceUrl: ROAM_SPACE })).toBe(
      `${ORIGIN}/space/${encodeURIComponent(ROAM_SPACE)}/data#it`,
    );
  });
});
