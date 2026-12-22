import { PostgrestError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type {
  CrossAppBase,
  CrossAppNode,
  CrossAppNodeSchema,
  CrossAppRelation,
  CrossAppRelationTripleSchema,
  CrossAppRelationTypeSchema,
  CrossAppUpsertData,
} from "../../crossAppContracts";
import type { LocalConceptDataInput } from "../../inputTypes";
import {
  findMissingSchemas,
  findSchemaKindIssues,
  mapUpsertResults,
  parseUpsertData,
  schemaReferences,
  toOrderedEntries,
  upsertEntries,
  type StoredSchema,
} from "../crossAppUpsert";

type JsonObject = Record<string, unknown>;

const toJson = (value: object): JsonObject =>
  JSON.parse(JSON.stringify(value)) as JsonObject;

const without = (value: object, key: string): JsonObject => {
  const json = toJson(value);
  delete json[key];
  return json;
};

const base = (localId: string): CrossAppBase => ({
  localId,
  createdAt: new Date("2026-06-14T11:00:00Z"),
  authorId: "account-local-1",
});

const claimType: CrossAppNodeSchema = { ...base("claim-type"), label: "Claim" };
const sourceType: CrossAppNodeSchema = {
  ...base("source-type"),
  label: "Source",
};
const evidenceType: CrossAppNodeSchema = {
  ...base("evidence-type"),
  label: "Evidence",
  slotDefinitions: { source: "source-type" },
};
const supports: CrossAppRelationTypeSchema = {
  ...base("supports"),
  label: "supports",
  complement: "is supported by",
};
const evidenceSupportsClaim: CrossAppRelationTripleSchema = {
  ...base("evidence-supports-claim"),
  relation: "supports",
  sourceType: "evidence-type",
  destinationType: "claim-type",
};

const node = (
  localId: string,
  nodeType: string,
  slots?: Record<string, string>,
): CrossAppNode => ({
  ...base(localId),
  modifiedAt: new Date("2026-06-14T12:00:00Z"),
  nodeType,
  coreTitle: localId,
  content: { direct: { value: localId } },
  ...(slots ? { slots } : {}),
});

const relation: CrossAppRelation = {
  ...base("relation-1"),
  relationType: "evidence-supports-claim",
  source: "evidence-1",
  destination: "claim-1",
};

// The citing node comes before its Source, so ordering has to move it.
const graph: CrossAppUpsertData = {
  nodeSchemas: [evidenceType, claimType, sourceType],
  relationTypeSchemas: [supports],
  relationTripleSchemas: [evidenceSupportsClaim],
  nodes: [
    node("evidence-1", "evidence-type", { source: "source-1" }),
    node("claim-1", "claim-type"),
    node("source-1", "source-type"),
  ],
  relations: [relation],
};

const storedSupports: StoredSchema = {
  source_local_id: "supports",
  literal_content: {
    roles: ["source", "destination"],
    label: "supports",
    complement: "is supported by",
  },
  is_relation: true,
};

const storedClaimType: StoredSchema = {
  source_local_id: "claim-type",
  literal_content: { label: "Claim" },
  is_relation: false,
};

const SPACE_URL = "https://roamresearch.com/#/app/graph-a";

const parse = (body: unknown): ReturnType<typeof parseUpsertData> =>
  parseUpsertData({ body, spaceUrl: SPACE_URL });

const deeplyNested = (depth: number): unknown =>
  JSON.parse(
    `{"nodeSchemas":[{"localId":"deep","createdAt":"2026-06-14T11:00:00Z","authorId":"a","label":"Deep","metadata":${'{"a":'.repeat(depth)}1${"}".repeat(depth)}}]}`,
  );

describe("parseUpsertData", () => {
  it("parses a body sent as JSON back to the contract values", () => {
    expect(parse(toJson(graph))).toStrictEqual({ success: true, data: graph });
  });

  it.each([
    { when: "is empty", body: {} },
    {
      when: "has an item whose rid names the path's space",
      body: {
        nodeSchemas: [toJson({ ...claimType, rid: `${SPACE_URL}/claim-type` })],
      },
    },
    {
      when: "has a relation whose destination is a RID in another space",
      body: {
        relations: [
          toJson({
            ...relation,
            destination: "https://roamresearch.com/#/app/graph-b/claim-9",
          }),
        ],
      },
    },
  ])("accepts a body that $when", ({ body }) => {
    expect(parse(body).success).toBe(true);
  });

  it.each([
    {
      when: "reuses a local id in another array",
      body: {
        nodes: [toJson(node("x", "claim-type"))],
        relations: [toJson({ ...relation, localId: "x" })],
      },
      issues: [
        {
          path: ["relations", 0, "localId"],
          message: "Another item in the body has this local id",
        },
      ],
    },
    {
      when: "has a triple schema without a source type",
      body: {
        relationTripleSchemas: [without(evidenceSupportsClaim, "sourceType")],
      },
      issues: [
        {
          path: ["relationTripleSchemas", 0, "sourceType"],
          message: "Required",
        },
      ],
    },
    {
      when: "has a rid that is not a RID",
      body: { relations: [toJson({ ...relation, rid: "relation-1" })] },
      issues: [
        {
          path: ["relations", 0, "rid"],
          message: "Not an https:// or orn: RID",
        },
      ],
    },
    ...["https://roamresearch.com/#/app/graph-b/relation-1", "orn:"].map(
      (rid) => ({
        when: `has an item whose rid is ${rid}`,
        body: { relations: [toJson({ ...relation, rid })] },
        issues: [
          {
            path: ["relations", 0, "rid"],
            message: "The rid names a space other than the one in the path",
          },
        ],
      }),
    ),
    {
      when: "has an item whose rid names another local id",
      body: {
        nodeSchemas: [
          toJson({ ...claimType, rid: `${SPACE_URL}/source-type` }),
        ],
      },
      issues: [
        {
          path: ["nodeSchemas", 0, "rid"],
          message: "The rid names a local id other than the item's localId",
        },
      ],
    },
    {
      when: "has inline content with its own rid",
      body: {
        nodes: [
          toJson({
            ...node("claim-1", "claim-type"),
            content: {
              direct: { value: "claim-1", rid: `${SPACE_URL}/claim-1` },
            },
          }),
        ],
      },
      issues: [
        {
          path: ["nodes", 0, "content", "direct", "rid"],
          message: "This route does not write this field yet",
        },
      ],
    },
    {
      when: "has a node whose type is a RID",
      body: {
        nodes: [toJson(node("claim-1", `${SPACE_URL}/no-such-type`))],
      },
      issues: [
        {
          path: ["nodes", 0, "nodeType"],
          message: "This route does not take a RID type yet",
        },
      ],
    },
    {
      when: "has a relation whose type is a RID",
      body: {
        relations: [
          toJson({ ...relation, relationType: "orn:roam.schema:graph-b/x" }),
        ],
      },
      issues: [
        {
          path: ["relations", 0, "relationType"],
          message: "This route does not take a RID type yet",
        },
      ],
    },
    {
      when: "has metadata nested 100,000 levels deep",
      body: deeplyNested(100_000),
      issues: [{ path: [], message: "The body is nested too deeply" }],
    },
  ])("refuses a body that $when", ({ body, issues }) => {
    expect(parse(body)).toEqual({ success: false, issues });
  });

  it.each([
    { kind: "nodeSchemas", item: claimType, field: "metadata", value: {} },
    {
      kind: "relationTypeSchemas",
      item: supports,
      field: "metadata",
      value: {},
    },
    {
      kind: "relationTripleSchemas",
      item: evidenceSupportsClaim,
      field: "metadata",
      value: {},
    },
    {
      kind: "nodes",
      item: node("claim-1", "claim-type"),
      field: "assets",
      value: [{ sourceRef: "a.png", contentHash: "ab" }],
    },
  ])(
    "refuses $kind with $field, which no converter writes yet",
    ({ kind, item, field, value }) => {
      expect(parse({ [kind]: [toJson({ ...item, [field]: value })] })).toEqual({
        success: false,
        issues: [
          {
            path: [kind, 0, field],
            message: "This route does not write this field yet",
          },
        ],
      });
    },
  );

  it("refuses inline content with a scale other than document", () => {
    const claim = node("claim-1", "claim-type");
    const withScales = {
      ...claim,
      content: {
        direct: { ...claim.content.direct, scale: "document" },
        full: { value: "Body", contentType: "text/plain", scale: "block" },
      },
    };
    expect(parse({ nodes: [toJson(withScales)] })).toEqual({
      success: false,
      issues: [
        {
          path: ["nodes", 0, "content", "full", "scale"],
          message: "This route stores inline content as a document",
        },
      ],
    });
  });

  const claimWithEmbedding = (embedding: object): JsonObject => {
    const claim = node("claim-1", "claim-type");
    return toJson({
      ...claim,
      content: { direct: { ...claim.content.direct, embedding } },
    });
  };

  it.each([
    {
      when: "names no model",
      embedding: { value: new Array<number>(1536).fill(0) },
    },
    {
      when: "names openai_text_embedding_3_small_1536",
      embedding: {
        value: new Array<number>(1536).fill(0),
        embedding: "openai_text_embedding_3_small_1536",
      },
    },
  ])(
    "accepts an inline embedding of 1,536 values that $when",
    ({ embedding }) => {
      expect(parse({ nodes: [claimWithEmbedding(embedding)] }).success).toBe(
        true,
      );
    },
  );

  it.each([
    {
      when: "a model the database has no table for",
      embedding: {
        value: new Array<number>(512).fill(0),
        embedding: "openai_text_embedding_3_small_512",
      },
      issue: {
        path: ["nodes", 0, "content", "direct", "embedding", "embedding"],
        message:
          "The database stores only openai_text_embedding_3_small_1536 embeddings",
      },
    },
    {
      when: "a vector that is not 1,536 values long",
      embedding: { value: [0.1, 0.2] },
      issue: {
        path: ["nodes", 0, "content", "direct", "embedding", "value"],
        message: "The database stores only embeddings of 1536 values",
      },
    },
  ])("refuses an inline embedding with $when", ({ embedding, issue }) => {
    expect(parse({ nodes: [claimWithEmbedding(embedding)] })).toEqual({
      success: false,
      issues: [issue],
    });
  });

  it("refuses a key outside the five root types", () => {
    expect(parse({ edges: [] })).toMatchObject({
      success: false,
      issues: [{ path: [] }],
    });
  });
});

describe("schemaReferences", () => {
  it("lists schema ids that are neither RIDs nor in the body", () => {
    const references = schemaReferences({
      nodeSchemas: [evidenceType],
      relationTypeSchemas: [supports],
      relationTripleSchemas: [
        {
          ...evidenceSupportsClaim,
          destinationType: "orn:roam.schema:graph-b/claim-type",
        },
        {
          ...evidenceSupportsClaim,
          localId: "evidence-contradicts-claim",
          relation: "contradicts",
        },
      ],
      nodes: [
        node("claim-1", "claim-type"),
        node("other-1", "https://example.com/space-b/other-type"),
      ],
      relations: [
        relation,
        { ...relation, localId: "relation-2", relationType: "claim-on-claim" },
      ],
    });
    expect(references.sort()).toEqual([
      "claim-on-claim",
      "claim-type",
      "contradicts",
      "source-type",
    ]);
  });

  it("keeps a triple's relation type when it is a RID", () => {
    const rid = "orn:roam.schema:graph-b/supports";
    expect(
      schemaReferences({
        nodeSchemas: [claimType, evidenceType, sourceType],
        relationTripleSchemas: [{ ...evidenceSupportsClaim, relation: rid }],
      }),
    ).toEqual([rid]);
  });
});

describe("findMissingSchemas", () => {
  const nodesOnly: CrossAppUpsertData = {
    relationTripleSchemas: [evidenceSupportsClaim],
    nodes: [node("claim-1", "claim-type")],
  };

  it("returns the references the database does not hold", () => {
    expect(
      findMissingSchemas({
        data: nodesOnly,
        storedSchemas: [storedSupports, storedClaimType],
      }).sort(),
    ).toEqual(["evidence-type"]);
  });

  it("counts a stored relation type without label and complement as missing", () => {
    expect(
      findMissingSchemas({
        data: { relationTripleSchemas: [evidenceSupportsClaim] },
        storedSchemas: [
          {
            source_local_id: "supports",
            literal_content: { label: "x" },
            is_relation: true,
          },
          {
            source_local_id: "evidence-type",
            literal_content: {},
            is_relation: false,
          },
          {
            source_local_id: "claim-type",
            literal_content: {},
            is_relation: false,
          },
        ],
      }),
    ).toEqual(["supports"]);
  });
});

describe("findSchemaKindIssues", () => {
  const NODE_ISSUE = {
    path: ["nodes", 0, "nodeType"],
    message: "A node's type can't be a relation schema",
  };
  const RELATION_ISSUE = {
    path: ["relations", 0, "relationType"],
    message: "A relation's type can't be a node schema",
  };

  it("finds nothing in a body whose nodes and relations name schemas of their own kind", () => {
    expect(findSchemaKindIssues({ data: graph, storedSchemas: [] })).toEqual(
      [],
    );
    expect(
      findSchemaKindIssues({
        data: {
          nodes: [node("claim-1", "claim-type")],
          relations: [{ ...relation, relationType: "supports" }],
        },
        storedSchemas: [storedSupports, storedClaimType],
      }),
    ).toEqual([]);
  });

  it.each([
    {
      when: "a relation type in the body",
      data: {
        relationTypeSchemas: [supports],
        nodes: [node("claim-1", "supports")],
      },
      storedSchemas: [],
    },
    {
      when: "a relation triple in the body",
      data: {
        relationTripleSchemas: [evidenceSupportsClaim],
        nodes: [node("claim-1", "evidence-supports-claim")],
      },
      storedSchemas: [],
    },
    {
      when: "a relation schema already in the space",
      data: { nodes: [node("claim-1", "supports")] },
      storedSchemas: [storedSupports],
    },
  ])("refuses a node whose type is $when", ({ data, storedSchemas }) => {
    expect(findSchemaKindIssues({ data, storedSchemas })).toEqual([NODE_ISSUE]);
  });

  it.each([
    {
      when: "a node schema in the body",
      data: {
        nodeSchemas: [claimType],
        relations: [{ ...relation, relationType: "claim-type" }],
      },
      storedSchemas: [],
    },
    {
      when: "a node schema already in the space",
      data: { relations: [{ ...relation, relationType: "claim-type" }] },
      storedSchemas: [storedClaimType],
    },
  ])("refuses a relation whose type is $when", ({ data, storedSchemas }) => {
    expect(findSchemaKindIssues({ data, storedSchemas })).toEqual([
      RELATION_ISSUE,
    ]);
  });

  it("goes by the body's schema when the space has one of the other kind under the same local id", () => {
    expect(
      findSchemaKindIssues({
        data: {
          nodeSchemas: [{ ...claimType, localId: "supports" }],
          nodes: [node("claim-1", "supports")],
        },
        storedSchemas: [storedSupports],
      }),
    ).toEqual([]);
  });

  it("refuses a triple whose relation is a node schema in the body, though the space has a relation type under that local id", () => {
    expect(
      findSchemaKindIssues({
        data: {
          nodeSchemas: [{ ...claimType, localId: "supports" }],
          relationTripleSchemas: [evidenceSupportsClaim],
        },
        storedSchemas: [storedSupports],
      }),
    ).toEqual([
      {
        path: ["relationTripleSchemas", 0, "relation"],
        message: "A triple's relation can't be a node schema",
      },
    ]);
  });

  it("accepts a triple whose relation is a relation type already in the space", () => {
    expect(
      findSchemaKindIssues({
        data: { relationTripleSchemas: [evidenceSupportsClaim] },
        storedSchemas: [storedSupports],
      }),
    ).toEqual([]);
  });
});

describe("toOrderedEntries", () => {
  it("puts every concept after the concepts it references", () => {
    const ids = toOrderedEntries({
      data: graph,
      storedSchemas: [],
      spaceUrl: SPACE_URL,
    }).map((e) => e.localId);
    expect([...ids].sort()).toEqual(
      [
        "claim-1",
        "claim-type",
        "evidence-1",
        "evidence-supports-claim",
        "evidence-type",
        "relation-1",
        "source-1",
        "source-type",
        "supports",
      ].sort(),
    );
    const before = (first: string, second: string): void =>
      expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
    before("source-type", "evidence-type");
    before("evidence-type", "evidence-1");
    before("source-type", "source-1");
    before("source-1", "evidence-1");
    before("supports", "evidence-supports-claim");
    before("evidence-supports-claim", "relation-1");
    before("evidence-1", "relation-1");
    before("claim-1", "relation-1");
  });

  it("orders a chain of 10,000 nodes, each citing the next as its Source", () => {
    const length = 10_000;
    const nodes = Array.from({ length }, (_, i) =>
      i + 1 < length
        ? node(`n-${i}`, "source-type", { source: `n-${i + 1}` })
        : node(`n-${i}`, "source-type"),
    );
    const ids = toOrderedEntries({
      data: { nodes },
      storedSchemas: [],
      spaceUrl: SPACE_URL,
    }).map((e) => e.localId);
    expect(ids).toEqual(nodes.map((n) => n.localId).reverse());
  });

  it.each([
    {
      when: "the cited node has no rid",
      spaceUrl: SPACE_URL,
      rid: `${SPACE_URL}/source-1`,
      source: node("source-1", "source-type"),
    },
    {
      when: "the cited node has its own rid",
      spaceUrl: SPACE_URL,
      rid: `${SPACE_URL}/source-1`,
      source: {
        ...node("source-1", "source-type"),
        rid: `${SPACE_URL}/source-1`,
      },
    },
    {
      when: "the RID is an orn",
      spaceUrl: "obsidian:vault-a",
      rid: "orn:obsidian.note:vault-a/source-1",
      source: node("source-1", "source-type"),
    },
  ])(
    "puts a node cited by a RID in this space first when $when",
    ({ spaceUrl, rid, source }) => {
      const nodes = [
        node("evidence-1", "evidence-type", { source: rid }),
        source,
      ];
      const ids = toOrderedEntries({
        data: { nodes },
        storedSchemas: [],
        spaceUrl,
      }).map((e) => e.localId);
      expect(ids).toEqual(["source-1", "evidence-1"]);
    },
  );

  it("leaves a node citing a RID in another space where the body put it", () => {
    const nodes = [
      node("evidence-1", "evidence-type", {
        source: "https://roamresearch.com/#/app/graph-b/source-1",
      }),
      node("source-1", "source-type"),
    ];
    const ids = toOrderedEntries({
      data: { nodes },
      storedSchemas: [],
      spaceUrl: SPACE_URL,
    }).map((e) => e.localId);
    expect(ids).toEqual(["evidence-1", "source-1"]);
  });

  it.each([
    { from: "the body", data: graph, storedSchemas: [] },
    {
      from: "the database",
      data: { relationTripleSchemas: [evidenceSupportsClaim] },
      storedSchemas: [storedSupports],
    },
  ])(
    "gives a triple its relation type's label and complement from $from",
    ({ data, storedSchemas }) => {
      const triple = toOrderedEntries({
        data,
        storedSchemas,
        spaceUrl: SPACE_URL,
      }).find((e) => e.localId === "evidence-supports-claim");
      expect(triple?.concept.literal_content).toEqual({
        roles: ["source", "destination"],
        label: "supports",
        complement: "is supported by",
      });
    },
  );

  it("writes createdAt as last_modified for every schema and relation that omits modifiedAt", () => {
    expect(JSON.stringify({ ...graph, nodes: [] })).not.toContain("modifiedAt");
    const parsed = parse(toJson(graph));
    if (!parsed.success) throw new Error("The graph did not parse");
    const entries = toOrderedEntries({
      data: parsed.data,
      storedSchemas: [],
      spaceUrl: SPACE_URL,
    });
    expect(
      entries
        .filter(({ kind }) => kind !== "nodes")
        .map(({ concept }) => concept.last_modified),
    ).toEqual(new Array<string>(6).fill("2026-06-14T11:00:00.000Z"));
    expect(
      entries
        .filter(({ kind }) => kind === "nodes")
        .flatMap(({ concept }) => [concept, ...(concept.contents_inline ?? [])])
        .map((row) => row.last_modified),
    ).toEqual(new Array<string>(6).fill("2026-06-14T12:00:00.000Z"));
  });

  it("throws for a triple whose relation type was not found", () => {
    expect(() =>
      toOrderedEntries({
        data: { relationTripleSchemas: [evidenceSupportsClaim] },
        storedSchemas: [],
        spaceUrl: SPACE_URL,
      }),
    ).toThrow("evidence-supports-claim");
  });
});

describe("mapUpsertResults", () => {
  it("maps each result to the local id at its position after ordering", () => {
    const entries = toOrderedEntries({
      data: graph,
      storedSchemas: [],
      spaceUrl: SPACE_URL,
    });
    const failures: Record<string, number> = {
      "evidence-1": -1,
      "relation-1": -2,
    };
    const ids = entries.map((e, index) => failures[e.localId] ?? 100 + index);
    const { upserted, failed } = mapUpsertResults({ entries, ids });
    expect(failed).toEqual([
      { localId: "evidence-1", kind: "nodes", reason: "unique_conflict" },
      { localId: "relation-1", kind: "relations", reason: "error" },
    ]);
    expect(upserted["source-1"]).toBe(
      100 + entries.findIndex((e) => e.localId === "source-1"),
    );
    expect(Object.keys(upserted)).toHaveLength(entries.length - 2);
  });
});

describe("upsertEntries", () => {
  const entriesOf = (
    data: CrossAppUpsertData,
  ): ReturnType<typeof toOrderedEntries> =>
    toOrderedEntries({ data, storedSchemas: [], spaceUrl: SPACE_URL });

  const database = (failures: Record<string, number> = {}) => {
    const calls: string[][] = [];
    const upsert = (concepts: LocalConceptDataInput[]) => {
      const localIds = concepts.map((concept) => concept.source_local_id ?? "");
      calls.push(localIds);
      return Promise.resolve({
        data: localIds.map(
          (localId, index) => failures[localId] ?? calls.length * 100 + index,
        ),
        error: null,
      });
    };
    return { calls, upsert };
  };

  it("writes each schema in a call after the schemas it references, then every node and relation in one call", async () => {
    const { calls, upsert } = database();
    const { data } = await upsertEntries({ entries: entriesOf(graph), upsert });
    expect(calls).toEqual([
      ["source-type", "claim-type", "supports"],
      ["evidence-type"],
      ["evidence-supports-claim"],
      ["source-1", "evidence-1", "claim-1", "relation-1"],
    ]);
    expect(data?.failed).toEqual([]);
    expect(data?.upserted).toMatchObject({
      "source-type": 100,
      "evidence-type": 200,
      "relation-1": 403,
    });
    expect(Object.keys(data?.upserted ?? {})).toHaveLength(9);
  });

  it("sends nothing that references a failed schema, through any chain of references", async () => {
    const { calls, upsert } = database({ "evidence-type": -1 });
    const { data } = await upsertEntries({ entries: entriesOf(graph), upsert });
    expect(calls).toEqual([
      ["source-type", "claim-type", "supports"],
      ["evidence-type"],
      ["source-1", "claim-1"],
    ]);
    expect(data?.failed).toEqual([
      {
        localId: "evidence-type",
        kind: "nodeSchemas",
        reason: "unique_conflict",
      },
      {
        localId: "evidence-supports-claim",
        kind: "relationTripleSchemas",
        reason: "dependency_failed",
      },
      { localId: "evidence-1", kind: "nodes", reason: "dependency_failed" },
      { localId: "relation-1", kind: "relations", reason: "dependency_failed" },
    ]);
    expect(Object.keys(data?.upserted ?? {}).sort()).toEqual([
      "claim-1",
      "claim-type",
      "source-1",
      "source-type",
      "supports",
    ]);
  });

  it("holds back a node that cites a held-back node by a RID in this space", async () => {
    const { calls, upsert } = database({ "source-type": -2 });
    const { data } = await upsertEntries({
      entries: entriesOf({
        nodeSchemas: [claimType, sourceType],
        nodes: [
          node("claim-1", "claim-type", { source: `${SPACE_URL}/source-1` }),
          node("source-1", "source-type"),
        ],
      }),
      upsert,
    });
    expect(calls).toEqual([["claim-type", "source-type"]]);
    expect(data?.failed).toEqual([
      { localId: "source-type", kind: "nodeSchemas", reason: "error" },
      { localId: "source-1", kind: "nodes", reason: "dependency_failed" },
      { localId: "claim-1", kind: "nodes", reason: "dependency_failed" },
    ]);
  });

  it("still sends a relation when one of its nodes fails", async () => {
    const { calls, upsert } = database({ "claim-1": -1 });
    const { data } = await upsertEntries({ entries: entriesOf(graph), upsert });
    expect(calls.at(-1)).toEqual([
      "source-1",
      "evidence-1",
      "claim-1",
      "relation-1",
    ]);
    expect(data?.failed).toEqual([
      { localId: "claim-1", kind: "nodes", reason: "unique_conflict" },
    ]);
  });

  it("returns the error of a call that fails and makes no call after it", async () => {
    const error = new PostgrestError({
      message: "upsert failed",
      details: "",
      hint: "",
      code: "XX000",
    });
    let calls = 0;
    const result = await upsertEntries({
      entries: entriesOf(graph),
      upsert: (concepts) => {
        calls += 1;
        return Promise.resolve(
          calls === 2
            ? { data: null, error }
            : { data: concepts.map((_, index) => index), error: null },
        );
      },
    });
    expect(result).toEqual({ data: null, error });
    expect(calls).toBe(2);
  });

  it("makes no call for a body without items", async () => {
    const { calls, upsert } = database();
    expect(await upsertEntries({ entries: entriesOf({}), upsert })).toEqual({
      data: { upserted: {}, failed: [] },
      error: null,
    });
    expect(calls).toEqual([]);
  });
});
