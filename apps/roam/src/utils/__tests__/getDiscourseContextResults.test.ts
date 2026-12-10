import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscourseNode } from "~/utils/getDiscourseNodes";
import type { DiscourseRelation } from "~/utils/getDiscourseRelations";

const mocks = vi.hoisted(() => ({
  findDiscourseNode: vi.fn(),
  fireQuery: vi.fn(),
  generateUID: vi.fn(),
  getStoredRelationsEnabled: vi.fn(),
  getTentativeOnlyRelationKeys: vi.fn(),
}));

vi.mock("~/utils/deriveDiscourseNodeAttribute", () => ({
  ANY_RELATION_NAME: "Has Any Relation To",
  ANY_RELATION_REGEX: /Has Any Relation To/i,
}));

vi.mock("~/utils/storedRelations", () => ({
  getStoredRelationsEnabled: mocks.getStoredRelationsEnabled,
}));

vi.mock("~/utils/findDiscourseNode", () => ({
  default: mocks.findDiscourseNode,
}));

vi.mock("~/utils/fireQuery", () => ({
  default: mocks.fireQuery,
}));

vi.mock("~/utils/getDiscourseNodes", () => ({
  default: () => [],
}));

vi.mock("~/utils/getDiscourseRelations", () => ({
  default: () => [],
}));

vi.mock("~/utils/tentativeRelations", () => ({
  getTentativeOnlyRelationKeys: mocks.getTentativeOnlyRelationKeys,
}));

import getDiscourseContextResults, {
  invalidateDiscourseContextCache,
} from "~/utils/getDiscourseContextResults";

const makeNode = ({
  type,
  text,
}: {
  type: string;
  text: string;
}): DiscourseNode => ({
  type,
  text,
  shortcut: "",
  specification: [],
  backedBy: "user",
  canvasSettings: {},
  format: "{content}",
});

describe("getDiscourseContextResults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        util: {
          generateUID: mocks.generateUID,
        },
      },
    };

    mocks.generateUID.mockReturnValue("condition");
    mocks.getStoredRelationsEnabled.mockReturnValue(true);
    mocks.findDiscourseNode.mockReturnValue({ type: "CLM" });
    mocks.getTentativeOnlyRelationKeys.mockResolvedValue(new Set());
  });

  it("regroups all-relation reified query results by schema order", async () => {
    const onResult = vi.fn();
    const nodes: DiscourseNode[] = [
      makeNode({ type: "CLM", text: "Claim" }),
      makeNode({ type: "QUE", text: "Question" }),
      makeNode({ type: "EVD", text: "Evidence" }),
    ];
    const relations: DiscourseRelation[] = [
      {
        id: "supports",
        label: "Supports",
        complement: "Supported By",
        source: "CLM",
        destination: "QUE",
        triples: [],
      },
      {
        id: "informs",
        label: "Informs",
        complement: "Informed By",
        source: "EVD",
        destination: "CLM",
        triples: [],
      },
    ];

    mocks.fireQuery.mockResolvedValue([
      {
        text: "Evidence A",
        uid: "evidence-a",
        relationUid: "informs",
        effectiveSource: "evidence-a",
      },
      {
        text: "Question A",
        uid: "question-a",
        relationUid: "supports",
        effectiveSource: "claim-a",
      },
    ]);

    const results = await getDiscourseContextResults({
      uid: "claim-a",
      nodes,
      relations,
      onResult,
    });

    expect(mocks.fireQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        returnNode: "Any",
        selections: [],
        findVariables: [
          { label: "relationUid", variable: "condition-relSchema" },
          { label: "effectiveSource", variable: "condition-relSource" },
        ],
      }),
    );

    expect(results[0]).toEqual({
      label: "Supports",
      results: {
        "question-a": {
          text: "Question A",
          uid: "question-a",
          relationUid: "supports",
          effectiveSource: "claim-a",
          target: "Question",
          complement: 0,
          id: "supports",
          ctxTargetUid: "claim-a",
        },
      },
    });
    expect(results[1]).toEqual({
      label: "Informed By",
      results: {
        "evidence-a": {
          text: "Evidence A",
          uid: "evidence-a",
          relationUid: "informs",
          effectiveSource: "evidence-a",
          target: "Evidence",
          complement: 1,
          id: "informs",
          ctxTargetUid: "claim-a",
        },
      },
    });
    expect(onResult).toHaveBeenNthCalledWith(1, results[0]);
    expect(onResult).toHaveBeenNthCalledWith(2, results[1]);
  });

  it("excludes tentative imported relation instances from reified results", async () => {
    const onResult = vi.fn();
    const nodes: DiscourseNode[] = [
      makeNode({ type: "CLM", text: "Claim" }),
      makeNode({ type: "QUE", text: "Question" }),
      makeNode({ type: "EVD", text: "Evidence" }),
    ];
    const relations: DiscourseRelation[] = [
      {
        id: "supports",
        label: "Supports",
        complement: "Supported By",
        source: "CLM",
        destination: "QUE",
        triples: [],
      },
      {
        id: "informs",
        label: "Informs",
        complement: "Informed By",
        source: "EVD",
        destination: "CLM",
        triples: [],
      },
    ];

    mocks.fireQuery.mockResolvedValue([
      {
        text: "Evidence A",
        uid: "evidence-a",
        relationUid: "informs",
        effectiveSource: "evidence-a",
      },
      {
        text: "Question A",
        uid: "question-a",
        relationUid: "supports",
        effectiveSource: "claim-a",
      },
    ]);
    mocks.getTentativeOnlyRelationKeys.mockResolvedValue(
      new Set(["supports|claim-a|question-a"]),
    );

    const results = await getDiscourseContextResults({
      uid: "claim-a",
      nodes,
      relations,
      onResult,
    });

    expect(results).toHaveLength(1);
    expect(results[0].label).toBe("Informed By");
    expect(Object.keys(results[0].results)).toEqual(["evidence-a"]);
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it("excludes tentative instances where the active node is the destination", async () => {
    const nodes: DiscourseNode[] = [
      makeNode({ type: "CLM", text: "Claim" }),
      makeNode({ type: "QUE", text: "Question" }),
      makeNode({ type: "EVD", text: "Evidence" }),
    ];
    const relations: DiscourseRelation[] = [
      {
        id: "supports",
        label: "Supports",
        complement: "Supported By",
        source: "CLM",
        destination: "QUE",
        triples: [],
      },
      {
        id: "informs",
        label: "Informs",
        complement: "Informed By",
        source: "EVD",
        destination: "CLM",
        triples: [],
      },
    ];

    mocks.fireQuery.mockResolvedValue([
      {
        text: "Evidence A",
        uid: "evidence-a",
        relationUid: "informs",
        effectiveSource: "evidence-a",
      },
      {
        text: "Question A",
        uid: "question-a",
        relationUid: "supports",
        effectiveSource: "claim-a",
      },
    ]);
    mocks.getTentativeOnlyRelationKeys.mockResolvedValue(
      new Set(["informs|evidence-a|claim-a"]),
    );

    const results = await getDiscourseContextResults({
      uid: "claim-a",
      nodes,
      relations,
    });

    expect(results).toHaveLength(1);
    expect(results[0].label).toBe("Supports");
    expect(Object.keys(results[0].results)).toEqual(["question-a"]);
  });
});

describe("discourse context cache invalidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: { util: { generateUID: mocks.generateUID } },
    };
    mocks.generateUID.mockReturnValue("cache-condition");
  });

  it("invalidates a changed node even when no panel is mounted, preserving other nodes", async () => {
    mocks.getStoredRelationsEnabled.mockReturnValue(false);
    mocks.findDiscourseNode.mockReturnValue({ type: "CLM" });
    const nodes = [
      makeNode({ type: "CLM", text: "Claim" }),
      makeNode({ type: "QUE", text: "Question" }),
    ];
    const relations: DiscourseRelation[] = [
      {
        id: "cache-supports",
        label: "Supports",
        complement: "Supported By",
        source: "CLM",
        destination: "QUE",
        triples: [],
      },
    ];
    const get = (uid: string) =>
      getDiscourseContextResults({ uid, nodes, relations });
    mocks.fireQuery.mockResolvedValue([]);
    await get("cache-node");
    await get("cache-other");
    mocks.fireQuery.mockClear();
    await get("cache-node");
    expect(mocks.fireQuery).not.toHaveBeenCalled();
    invalidateDiscourseContextCache({ uids: ["cache-node"] });
    await get("cache-other");
    expect(mocks.fireQuery).not.toHaveBeenCalled();
    await get("cache-node");
    expect(mocks.fireQuery).toHaveBeenCalledOnce();
  });
});
