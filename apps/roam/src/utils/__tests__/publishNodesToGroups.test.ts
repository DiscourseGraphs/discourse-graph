import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossAppNode } from "@repo/database/crossAppContracts";
import type { DGSupabaseClient } from "@repo/database/lib/client";
import type { DiscourseNode } from "~/utils/getDiscourseNodes";
import type { DiscourseRelation } from "~/utils/getDiscourseRelations";
import type { ReifiedRelationDataWithRelId } from "~/utils/createReifiedBlock";
import { contentTypes } from "@repo/content-model";

const mocks = vi.hoisted(() => ({
  getDiscourseNodes: vi.fn(),
  getAvailableGroupIds: vi.fn(),
  getFeatureFlag: vi.fn(() => false),
  getPublicEndpointIds: vi.fn().mockResolvedValue(new Set<string>()),
  ensurePartialSpaceAccess: vi.fn(),
  internalError: vi.fn(),
  renderToast: vi.fn(),
  getDiscourseRelations: vi.fn(),
  getReifiedRelations: vi.fn(),
  readImportedSourceIdentity: vi.fn(),
  getPublishedGroupIdsByRid: vi.fn(),
}));

vi.mock("roamjs-components/components/Toast", () => ({
  default: mocks.renderToast,
}));

vi.mock("~/utils/getDiscourseNodes", () => ({
  default: mocks.getDiscourseNodes,
}));

vi.mock("~/utils/getDiscourseRelations", () => ({
  default: mocks.getDiscourseRelations,
}));

vi.mock("~/utils/createReifiedBlock", () => ({
  getReifiedRelations: mocks.getReifiedRelations,
}));

vi.mock("~/utils/relationSchemaAcceptance", () => ({
  excludeProvisionalRelationSchemas: <T>(relations: T[]) => relations,
}));

vi.mock("~/utils/internalError", () => ({
  default: mocks.internalError,
}));

vi.mock("~/utils/importedSourceIdentity", () => ({
  readImportedSourceIdentity: mocks.readImportedSourceIdentity,
}));

vi.mock("roamjs-components/queries/getPageTitleByPageUid", () => ({
  default: (uid: string) =>
    uid === SOURCE_UID
      ? SOURCE_TITLE
      : uid === SECOND_SOURCE_UID
        ? SECOND_SOURCE_TITLE
        : "",
}));

vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: (title: string) =>
    title === SOURCE_TITLE
      ? SOURCE_UID
      : title === SECOND_SOURCE_TITLE
        ? SECOND_SOURCE_UID
        : "",
}));

vi.mock("~/utils/roamToCrossAppConverters", () => ({
  nodeUidsWithTypeToCrossApp: vi.fn(),
  nodeSchemaToCrossApp: (s: DiscourseNode) => ({
    localId: s.type,
    label: s.text,
    authorId: "author-1",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    format: s.format,
  }),
  reifiedRelationToCrossApp: (r: ReifiedRelationDataWithRelId) => ({
    localId: r.relationId,
    relationType: r.hasSchema,
    source: r.sourceUid,
    destination: r.destinationUid,
    authorId: "author-1",
  }),
  relationTripleSchemaToCrossApp: (r: DiscourseRelation) => ({
    localId: r.id,
    sourceType: r.source,
    destinationType: r.destination,
    label: r.label,
    complement: r.complement,
    authorId: "author-1",
  }),
}));

vi.mock("@repo/database/lib/groups", () => ({
  EVERYONE_UID: "00000000-0000-0000-0000-000000000000",
  getAvailableGroupIds: mocks.getAvailableGroupIds,
  getPublicEndpointIds: mocks.getPublicEndpointIds,
  ensurePartialSpaceAccess: mocks.ensurePartialSpaceAccess,
  getPublishedGroupIdsByRid: mocks.getPublishedGroupIdsByRid,
}));

vi.mock("@repo/database/lib/contextFunctions", () => ({
  isIgnorableUpsertError: (error: { code?: string } | null) =>
    !error || error.code === "23505",
}));

vi.mock("~/components/settings/utils/accessors", () => ({
  getFeatureFlag: mocks.getFeatureFlag,
}));

// Keeps the real switch by default, so tests can opt in to web publishing being
// turned back on.
vi.mock("~/utils/webPublishing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/utils/webPublishing")>();
  return {
    ...actual,
    isWebPublishingEnabled: vi.fn(actual.isWebPublishingEnabled),
  };
});

import { publishNodesToGroups } from "~/utils/publishNodesToGroups";
import { isWebPublishingEnabled } from "~/utils/webPublishing";

const SPACE_ID = 42;
const GROUP_ID = "group-1";
const SCHEMA_UID = "schema-1";
const SOURCE_UID = "source-1";
const SOURCE_TITLE = "@sun2019direct";
const SECOND_SOURCE_UID = "source-2";
const SECOND_SOURCE_TITLE = "@lee2020second";
const SOURCE_RID = "orn:obsidian.note:vault-a/node-1";

const claimSchema: DiscourseNode = {
  type: SCHEMA_UID,
  text: "Claim",
  shortcut: "C",
  specification: [],
  backedBy: "user",
  canvasSettings: {},
  format: "[[CLM]] - {content}",
};

const makeCrossAppNode = ({
  uid,
  title,
  coreTitle = title,
  nodeType = SCHEMA_UID,
  slots,
}: {
  uid: string;
  title: string;
  coreTitle?: string;
  nodeType?: string;
  slots?: CrossAppNode["slots"];
}): CrossAppNode => ({
  localId: uid,
  nodeType,
  coreTitle,
  authorId: "user-1",
  createdAt: new Date("2026-01-02T00:00:00.000Z"),
  modifiedAt: new Date("2026-01-03T00:00:00.000Z"),
  content: {
    direct: { localId: uid, value: title },
    full: {
      localId: uid,
      value: `Body\n`,
      contentType: contentTypes.roamMarkdown,
      scale: "document",
    },
  },
  ...(slots ? { slots } : {}),
});

type RpcArgs = { v_space_id: number; data: Record<string, unknown>[] };

type SelectResponse = {
  data: { source_local_id: string; name?: string }[];
  error: null;
};

type FakeSelectBuilder = PromiseLike<SelectResponse> & {
  url: { search: string };
  eq: (column: string, value: unknown) => FakeSelectBuilder;
  in: (column: string, values: string[]) => FakeSelectBuilder;
  is: (column: string, value: null) => FakeSelectBuilder;
  order: (column: string) => FakeSelectBuilder;
  range: () => Promise<SelectResponse>;
};

type StoredConcept = {
  source_local_id: string;
  name: string;
  space_id?: number;
  reference_content?: Record<string, unknown> | null;
};

// The API silently truncates a response at this many rows.
const RESPONSE_ROW_LIMIT = 1000;

type Filter = ["eq" | "in" | "is", string, unknown];

const fieldValue = (row: StoredConcept, column: string): unknown => {
  const [field, key] = column.split("->>");
  const value =
    field === "space_id"
      ? (row.space_id ?? SPACE_ID)
      : row[field as keyof StoredConcept];
  return key === undefined
    ? value
    : ((value as Record<string, unknown> | null | undefined)?.[key] ?? null);
};

const matchesFilters = (row: StoredConcept, filters: Filter[]): boolean =>
  filters.every(([op, column, value]) => {
    const actual = fieldValue(row, column);
    return op === "in"
      ? (value as unknown[]).includes(actual)
      : actual === value;
  });

const makeFakeClient = ({
  syncedUids = [],
  storedConcepts = [],
  rpcResponse,
  updateError,
  failedUpsertUids = [],
}: {
  syncedUids?: string[];
  storedConcepts?: StoredConcept[];
  rpcResponse?: { data: number[] | null; error: { message: string } | null };
  updateError?: { message: string };
  failedUpsertUids?: string[];
}) => {
  const rpcCalls: { fn: string; args: RpcArgs }[] = [];
  const conceptLookups: string[][] = [];
  const grantLookups: string[][] = [];
  const upsertCalls: {
    table: string;
    rows: Record<string, unknown>[];
    options: Record<string, unknown>;
  }[] = [];
  const updateCalls: {
    table: string;
    values: Record<string, unknown>;
    filters: unknown[][];
  }[] = [];
  const storedRows = storedConcepts.map((row) => ({ ...row }));
  const selectResult = (
    table: string,
    filters: Filter[],
  ): Promise<SelectResponse> =>
    Promise.resolve({
      data:
        table === "my_concepts"
          ? syncedUids.map((uid) => ({ source_local_id: uid }))
          : table === "Concept"
            ? storedRows
                .filter((row) => matchesFilters(row, filters))
                .slice(0, RESPONSE_ROW_LIMIT)
                .map(({ source_local_id, name }) => ({ source_local_id, name }))
            : [],
      error: null,
    });
  // Main's builder already answers what the asset stage asks of `select`: `eq` chains and
  // the builder is awaitable on its own, which is the shape `publishNodeAssets` uses when
  // it reads a node's existing references with two `eq`s and no `in`.
  const makeSelectBuilder = (table: string): FakeSelectBuilder => {
    const filters: Filter[] = [];
    const builder: FakeSelectBuilder = {
      url: { search: "" },
      eq: (column, value) => {
        filters.push(["eq", column, value]);
        return builder;
      },
      in: (column, values) => {
        if (table === "ResourceAccess" && column === "account_uid")
          grantLookups.push(values);
        if (table === "my_concepts") conceptLookups.push(values);
        filters.push(["in", column, values]);
        return builder;
      },
      is: (column, value) => {
        filters.push(["is", column, value]);
        return builder;
      },
      order: (column) => {
        builder.url.search += `&order=${column}`;
        return builder;
      },
      range: () => selectResult(table, filters),
      then: (onfulfilled, onrejected) =>
        selectResult(table, filters).then(onfulfilled, onrejected),
    };
    return builder;
  };
  const deleteFilter = (): Record<string, unknown> => ({
    eq: () => deleteFilter(),
    notIn: () => deleteFilter(),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ error: null }).then(resolve),
  });
  const updateFilter = (
    table: string,
    values: Record<string, unknown>,
    filters: Filter[],
  ): Record<string, unknown> &
    PromiseLike<{ error: { message: string } | null }> => {
    const filter = (op: Filter[0]) => (column: string, value: unknown) => {
      filters.push([op, column, value]);
      return updateFilter(table, values, filters);
    };
    return {
      eq: filter("eq"),
      in: filter("in"),
      is: filter("is"),
      then: (onfulfilled, onrejected) => {
        if (!updateError && table === "Concept")
          for (const row of storedRows)
            if (matchesFilters(row, filters)) Object.assign(row, values);
        return Promise.resolve({ error: updateError ?? null }).then(
          onfulfilled,
          onrejected,
        );
      },
    };
  };
  const client = {
    from: (table: string) => ({
      select: () => makeSelectBuilder(table),
      delete: () => deleteFilter(),
      update: (values: Record<string, unknown>) => {
        const filters: Filter[] = [];
        updateCalls.push({ table, values, filters });
        return updateFilter(table, values, filters);
      },
      upsert: (
        rows: Record<string, unknown>[],
        options: Record<string, unknown>,
      ) => {
        upsertCalls.push({ table, rows, options });
        return Promise.resolve({ error: null });
      },
    }),
    rpc: (fn: string, args: RpcArgs) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(
        rpcResponse ?? {
          data: args.data.map((concept, i) =>
            failedUpsertUids.includes(concept.source_local_id as string)
              ? -2
              : i + 1,
          ),
          error: null,
        },
      );
    },
  } as unknown as DGSupabaseClient;
  return {
    client,
    rpcCalls,
    conceptLookups,
    grantLookups,
    upsertCalls,
    updateCalls,
    storedRows,
  };
};

describe("publishNodesToGroups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDiscourseNodes.mockReturnValue([claimSchema]);
    mocks.getAvailableGroupIds.mockResolvedValue([GROUP_ID]);
    mocks.getDiscourseRelations.mockReturnValue([]);
    mocks.getReifiedRelations.mockResolvedValue([]);
    mocks.readImportedSourceIdentity.mockReturnValue(undefined);
    mocks.getPublishedGroupIdsByRid.mockImplementation(
      ({ rids }: { rids: string[] }) =>
        Promise.resolve(Object.fromEntries(rids.map((rid) => [rid, []]))),
    );
    mocks.ensurePartialSpaceAccess.mockImplementation(
      ({ groupIds }: { groupIds: string[] }) =>
        Promise.resolve({
          existing: Object.fromEntries(groupIds.map((g) => [g, "partial"])),
          missing: {},
        }),
    );
  });

  it("upserts the schema and the complete node concept before granting access to a new node", async () => {
    const { client, rpcCalls, upsertCalls } = makeFakeClient({});

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [
        makeCrossAppNode({
          uid: "node-1",
          title: "CLM - new claim",
          coreTitle: "new claim",
        }),
      ],
    });

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe("upsert_concepts");
    const { v_space_id: rpcSpaceId, data } = rpcCalls[0].args;
    expect(rpcSpaceId).toBe(SPACE_ID);
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      source_local_id: SCHEMA_UID,
      is_schema: true,
      name: "Claim",
      literal_content: { format: "[[CLM]] - {content}" },
    });
    expect(data[1]).toMatchObject({
      source_local_id: "node-1",
      name: "CLM - new claim",
      schema_represented_by_local_id: SCHEMA_UID,
      literal_content: { core_title: "new claim" },
    });
    expect(data[1].contents_inline).toEqual([
      expect.objectContaining({
        source_local_id: "node-1",
        variant: "direct",
        text: "CLM - new claim",
      }),
      expect.objectContaining({
        source_local_id: "node-1",
        variant: "full",
        text: "Body\n",
        content_type: contentTypes.roamMarkdown,
      }),
    ]);

    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0].table).toBe("ResourceAccess");
    expect(upsertCalls[0].options).toEqual({ ignoreDuplicates: true });
    expect(upsertCalls[0].rows).toEqual(
      expect.arrayContaining([
        {
          account_uid: GROUP_ID,
          source_local_id: "node-1",
          space_id: SPACE_ID,
        },
        {
          account_uid: GROUP_ID,
          source_local_id: SCHEMA_UID,
          space_id: SPACE_ID,
        },
      ]),
    );
    expect(result.publishedNodeUids).toEqual(["node-1"]);
    expect(result.publishedNodeSchemaUids).toEqual([SCHEMA_UID]);
    expect(result.syncedNodeSchemaUids).toEqual([SCHEMA_UID]);
    expect(result.okGroupIds).toEqual([GROUP_ID]);
    expect(result.failedUpsertUids).toEqual([]);
  });

  it("refuses to publish a selected imported copy as a local public node", async () => {
    mocks.readImportedSourceIdentity.mockReturnValue({
      sourceNodeRid: "orn:obsidian.note:other/source",
    });
    const { client, upsertCalls } = makeFakeClient({});
    await expect(
      publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: ["00000000-0000-0000-0000-000000000000"],
        nodes: [makeCrossAppNode({ uid: "copy", title: "Imported" })],
      }),
    ).rejects.toThrow("original graph or vault");
    expect(upsertCalls).toHaveLength(0);
  });

  it("refuses a public grant when web publishing is disabled", async () => {
    const everyone = "00000000-0000-0000-0000-000000000000";
    const { client, upsertCalls } = makeFakeClient({});
    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [everyone],
      nodes: [makeCrossAppNode({ uid: "node-1", title: "private" })],
    });
    expect(result.failedGroupIds).toEqual([everyone]);
    expect(upsertCalls).toHaveLength(0);
  });

  describe("with the web publishing admin flag on", () => {
    const everyone = "00000000-0000-0000-0000-000000000000";
    const grantedGroupIds = (
      upsertCalls: { table: string; rows: Record<string, unknown>[] }[],
    ): unknown[] =>
      upsertCalls
        .filter(({ table }) => table === "ResourceAccess")
        .flatMap(({ rows }) => rows)
        .map((row) => row.account_uid);

    beforeEach(() => {
      mocks.getFeatureFlag.mockReturnValue(true);
    });

    afterEach(() => {
      mocks.getFeatureFlag.mockReturnValue(false);
    });

    it("still refuses a public grant", async () => {
      const { client, upsertCalls } = makeFakeClient({});

      const result = await publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: [everyone],
        nodes: [makeCrossAppNode({ uid: "node-1", title: "CLM - public" })],
      });

      expect(result.okGroupIds).toEqual([]);
      expect(result.failedGroupIds).toEqual([everyone]);
      expect(upsertCalls).toHaveLength(0);
    });

    it("publishes to the requested group without the public grant", async () => {
      const { client, upsertCalls } = makeFakeClient({});

      const result = await publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: [GROUP_ID, everyone],
        nodes: [makeCrossAppNode({ uid: "node-1", title: "CLM - claim" })],
      });

      expect(result.okGroupIds).toEqual([GROUP_ID]);
      expect(result.failedGroupIds).toEqual([everyone]);
      expect(grantedGroupIds(upsertCalls)).toContain(GROUP_ID);
      expect(grantedGroupIds(upsertCalls)).not.toContain(everyone);
    });
  });

  it("publishes to the web for someone in no group once it is turned back on", async () => {
    vi.mocked(isWebPublishingEnabled).mockReturnValueOnce(true);
    const everyone = "00000000-0000-0000-0000-000000000000";
    mocks.getAvailableGroupIds.mockResolvedValue([]);
    const { client, upsertCalls } = makeFakeClient({});

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [everyone],
      nodes: [makeCrossAppNode({ uid: "node-1", title: "CLM - public" })],
    });

    expect(mocks.ensurePartialSpaceAccess).toHaveBeenCalledWith(
      expect.objectContaining({ groupIds: [everyone] }),
    );
    expect(upsertCalls[0].rows).toEqual(
      expect.arrayContaining([
        {
          account_uid: everyone,
          source_local_id: "node-1",
          space_id: SPACE_ID,
        },
      ]),
    );
    expect(result.okGroupIds).toEqual([everyone]);
    expect(result.failedGroupIds).toEqual([]);
  });

  it("still refuses a group the user is not a member of", async () => {
    mocks.getAvailableGroupIds.mockResolvedValue([]);
    const { client, upsertCalls } = makeFakeClient({});

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [makeCrossAppNode({ uid: "node-1", title: "CLM - private" })],
    });

    expect(upsertCalls).toHaveLength(0);
    expect(result.failedGroupIds).toEqual([GROUP_ID]);
  });

  it("still upserts title and full content when republishing an already-synced node", async () => {
    const { client, rpcCalls } = makeFakeClient({ syncedUids: [SCHEMA_UID] });

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [
        makeCrossAppNode({ uid: "node-1", title: "CLM - updated title" }),
      ],
    });

    const { data } = rpcCalls[0].args;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ source_local_id: "node-1" });
    expect(data[0].contents_inline).toEqual([
      expect.objectContaining({
        variant: "direct",
        text: "CLM - updated title",
      }),
      expect.objectContaining({
        variant: "full",
        text: "Body\n",
      }),
    ]);
    expect(result.syncedNodeSchemaUids).toEqual([]);
    expect(result.publishedNodeUids).toEqual(["node-1"]);
    expect(result.okGroupIds).toEqual([GROUP_ID]);
  });

  it("grants no access at all when the concept upsert request fails", async () => {
    const { client, upsertCalls } = makeFakeClient({
      rpcResponse: { data: null, error: { message: "boom" } },
    });

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [makeCrossAppNode({ uid: "node-1", title: "CLM - new claim" })],
    });

    expect(upsertCalls).toHaveLength(0);
    expect(result.publishedNodeUids).toEqual([]);
    expect(result.okGroupIds).toEqual([]);
  });

  it.each([
    { code: -1, label: "unique-violation" },
    { code: -2, label: "generic-error" },
  ])(
    "withholds grants for nodes whose upsert failed with $label",
    async ({ code }) => {
      const { client, upsertCalls } = makeFakeClient({
        syncedUids: [SCHEMA_UID],
        rpcResponse: { data: [7, code], error: null },
      });

      const result = await publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: [GROUP_ID],
        nodes: [
          makeCrossAppNode({ uid: "node-1", title: "CLM - publishes" }),
          makeCrossAppNode({ uid: "node-2", title: "CLM - fails" }),
        ],
      });

      expect(result.failedUpsertUids).toEqual(["node-2"]);
      expect(result.publishedNodeUids).toEqual(["node-1"]);
      const grantedIds = upsertCalls[0].rows.map((r) => r.source_local_id);
      expect(grantedIds).toContain("node-1");
      expect(grantedIds).toContain(SCHEMA_UID);
      expect(grantedIds).not.toContain("node-2");
    },
  );

  it("publishes a node whose asset cannot be fetched, with its content intact and the failure reported", async () => {
    const assetUrl =
      "https://firebasestorage.googleapis.com/v0/b/firescript-577a2.appspot.com/o/imgs%2Fapp%2FMAPLab%2FlqP2ioVNC3.png?alt=media&token=9f1c07a4";
    const node = makeCrossAppNode({ uid: "node-1", title: "Claim one" });
    const markdown = `# Claim one\n\n![](${assetUrl})\n`;
    node.content.full = { ...node.content.full!, value: markdown };
    // `findAssetReferences` reads the graph name to recognise this graph's own assets.
    vi.stubGlobal("window", {
      roamAlphaAPI: { graph: { name: "MAPLab" } },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: false, status: 500 } as unknown as Response),
      ),
    );
    const { client, rpcCalls } = makeFakeClient({});

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [node],
    });

    expect(result.publishedNodeUids).toContain("node-1");
    expect(result.failedUpsertUids).toEqual([]);
    expect(result.assetResults).toEqual([
      {
        status: "failed",
        sourceRef: assetUrl,
        sourceLocalId: "node-1",
        error: expect.stringContaining(
          "Could not read asset descriptor",
        ) as unknown,
      },
    ]);
    // The content that was upserted still carries the asset link.
    const upserted = rpcCalls
      .flatMap(({ args }) => args.data)
      .find((row) => row.source_local_id === "node-1");
    expect(JSON.stringify(upserted)).toContain(assetUrl);
    expect(node.content.full?.value).toBe(markdown);

    vi.unstubAllGlobals();
  });

  it("withholds dependent nodes when their schema upsert fails", async () => {
    const { client, upsertCalls } = makeFakeClient({
      rpcResponse: { data: [-1, 2, 3], error: null },
    });

    const result = await publishNodesToGroups({
      client,
      spaceId: SPACE_ID,
      groupIds: [GROUP_ID],
      nodes: [
        makeCrossAppNode({ uid: "node-1", title: "CLM - first" }),
        makeCrossAppNode({ uid: "node-2", title: "CLM - second" }),
      ],
    });

    expect(result.failedUpsertUids).toEqual([SCHEMA_UID, "node-1", "node-2"]);
    expect(result.publishedNodeUids).toEqual([]);
    expect(result.publishedNodeSchemaUids).toEqual([]);
    expect(upsertCalls[0].rows).toEqual([]);
  });

  describe("relation with an imported end", () => {
    const OTHER_GROUP_ID = "group-2";
    const TRIPLE_UID = "triple-1";
    const IMPORTED_TYPE_UID = "imported-type-1";
    const IMPORTED_UID = "imported-1";
    const IMPORTED_RID = "orn:obsidian.note:vault-a/node-9";

    beforeEach(() => {
      mocks.getAvailableGroupIds.mockResolvedValue([GROUP_ID, OTHER_GROUP_ID]);
      mocks.getDiscourseNodes.mockReturnValue([
        claimSchema,
        { ...claimSchema, type: IMPORTED_TYPE_UID, text: "Result" },
      ]);
      mocks.getDiscourseRelations.mockReturnValue([
        {
          id: TRIPLE_UID,
          label: "supports",
          complement: "supported by",
          source: SCHEMA_UID,
          destination: IMPORTED_TYPE_UID,
          triples: [],
        },
      ]);
      mocks.getReifiedRelations.mockResolvedValue([
        {
          relationId: "rel-1",
          hasSchema: TRIPLE_UID,
          sourceUid: "node-1",
          destinationUid: IMPORTED_UID,
        },
      ]);
      mocks.readImportedSourceIdentity.mockImplementation((uid: string) =>
        uid === IMPORTED_UID
          ? {
              sourceModifiedAt: "2026-06-14T15:00:00.000Z",
              sourceNodeRid: IMPORTED_RID,
            }
          : undefined,
      );
    });

    const publish = (client: DGSupabaseClient) =>
      publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: [GROUP_ID, OTHER_GROUP_ID],
        nodes: [makeCrossAppNode({ uid: "node-1", title: "[[CLM]] - claim" })],
      });

    const grantedGroupIds = (
      upsertCalls: { table: string; rows: Record<string, unknown>[] }[],
      sourceLocalId: string,
    ) =>
      upsertCalls
        .filter(({ table }) => table === "ResourceAccess")
        .flatMap(({ rows }) => rows)
        .filter((row) => row.source_local_id === sourceLocalId)
        .map((row) => row.account_uid);

    it.each([{ groups: [] }, { groups: [GROUP_ID] }])(
      "checks an imported public endpoint with ordinary groups $groups",
      async ({ groups }) => {
        const everyone = "00000000-0000-0000-0000-000000000000";
        vi.mocked(isWebPublishingEnabled).mockReturnValueOnce(true);
        mocks.getPublicEndpointIds.mockResolvedValueOnce(
          new Set([IMPORTED_UID]),
        );
        const { client, grantLookups, upsertCalls } = makeFakeClient({});
        await publishNodesToGroups({
          client,
          spaceId: SPACE_ID,
          groupIds: [everyone, ...groups],
          nodes: [makeCrossAppNode({ uid: "node-1", title: "Claim" })],
        });

        expect(grantLookups).toEqual(groups.length ? [groups] : []);
        expect(mocks.getPublicEndpointIds).toHaveBeenCalledWith({
          spaceId: SPACE_ID,
          endpoints: [{ id: IMPORTED_UID, importedRid: IMPORTED_RID }],
        });
        expect(grantedGroupIds(upsertCalls, "rel-1")).toEqual([everyone]);
      },
    );

    it("grants the relation only to the groups the imported end is published to", async () => {
      mocks.getPublishedGroupIdsByRid.mockResolvedValue({
        [IMPORTED_RID]: [GROUP_ID],
      });
      const { client, rpcCalls, upsertCalls } = makeFakeClient({});

      await publish(client);

      expect(mocks.getPublishedGroupIdsByRid).toHaveBeenCalledWith({
        client,
        rids: [IMPORTED_RID],
      });
      expect(
        rpcCalls[0].args.data.map((concept) => concept.source_local_id),
      ).toContain("rel-1");
      expect(grantedGroupIds(upsertCalls, "rel-1")).toEqual([GROUP_ID]);
      expect(grantedGroupIds(upsertCalls, "node-1")).toEqual([
        GROUP_ID,
        OTHER_GROUP_ID,
      ]);
    });

    it("uploads the imported end's node type before the triple, and grants it with the relation", async () => {
      mocks.getPublishedGroupIdsByRid.mockResolvedValue({
        [IMPORTED_RID]: [GROUP_ID],
      });
      const { client, rpcCalls, upsertCalls } = makeFakeClient({
        syncedUids: [SCHEMA_UID],
      });

      await publish(client);

      const upserted = rpcCalls[0].args.data.map(
        (concept) => concept.source_local_id,
      );
      expect(upserted).toContain(IMPORTED_TYPE_UID);
      expect(upserted.indexOf(IMPORTED_TYPE_UID)).toBeLessThan(
        upserted.indexOf(TRIPLE_UID),
      );
      expect(grantedGroupIds(upsertCalls, IMPORTED_TYPE_UID)).toEqual([
        GROUP_ID,
      ]);
    });

    it("withholds the relation's grant when its triple fails to upsert", async () => {
      mocks.getPublishedGroupIdsByRid.mockResolvedValue({
        [IMPORTED_RID]: [GROUP_ID],
      });
      const { client, upsertCalls } = makeFakeClient({
        failedUpsertUids: [TRIPLE_UID],
      });

      const result = await publish(client);

      expect(result.failedUpsertUids).toContain(TRIPLE_UID);
      expect(grantedGroupIds(upsertCalls, "rel-1")).toEqual([]);
      expect(grantedGroupIds(upsertCalls, TRIPLE_UID)).toEqual([]);
    });

    it("neither syncs nor grants the relation when the imported end is published to no group", async () => {
      const { client, rpcCalls, upsertCalls } = makeFakeClient({});

      await publish(client);

      expect(
        rpcCalls[0].args.data.map((concept) => concept.source_local_id),
      ).not.toContain("rel-1");
      expect(grantedGroupIds(upsertCalls, "rel-1")).toEqual([]);
    });
  });

  describe("source slot", () => {
    const evidenceNode = (sourceId: string) =>
      makeCrossAppNode({
        uid: "node-1",
        title: `[[EVD]] - finding - [[${SOURCE_TITLE}]]`,
        slots: { sourceDocument: sourceId },
      });
    const publish = (
      client: DGSupabaseClient,
      nodes: CrossAppNode[] = [evidenceNode(SOURCE_UID)],
    ) =>
      publishNodesToGroups({
        client,
        spaceId: SPACE_ID,
        groupIds: [GROUP_ID],
        nodes,
      });

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("keeps the source slot when the source is already a concept in the space", async () => {
      const { client, rpcCalls, conceptLookups } = makeFakeClient({
        syncedUids: [SCHEMA_UID, SOURCE_UID],
      });

      await publish(client);

      expect(conceptLookups[0]).toContain(SOURCE_UID);
      expect(rpcCalls[0].args.data).toHaveLength(1);
      expect(rpcCalls[0].args.data[0]).toMatchObject({
        source_local_id: "node-1",
        local_reference_content: { sourceDocument: SOURCE_UID },
      });
      expect(mocks.renderToast).not.toHaveBeenCalled();
    });

    it("looks a source up once however many nodes reference it", async () => {
      const { client, conceptLookups } = makeFakeClient({
        syncedUids: [SCHEMA_UID, SOURCE_UID],
      });

      await publish(client, [
        evidenceNode(SOURCE_UID),
        makeCrossAppNode({
          uid: "node-2",
          title: `[[EVD]] - another finding - [[${SOURCE_TITLE}]]`,
          slots: { sourceDocument: SOURCE_UID },
        }),
      ]);

      expect(conceptLookups[0].filter((id) => id === SOURCE_UID)).toHaveLength(
        1,
      );
    });

    it("omits the source slot and warns when the source is not a concept in the space", async () => {
      const { client, rpcCalls, upsertCalls } = makeFakeClient({
        syncedUids: [SCHEMA_UID],
      });

      const result = await publish(client);

      expect(rpcCalls[0].args.data).toHaveLength(1);
      expect(rpcCalls[0].args.data[0]).toMatchObject({
        source_local_id: "node-1",
      });
      expect(rpcCalls[0].args.data[0].local_reference_content).toBeUndefined();
      expect(mocks.renderToast).toHaveBeenCalledTimes(1);
      expect(mocks.renderToast).toHaveBeenCalledWith({
        id: `publish-missing-source-${SOURCE_UID}`,
        intent: "warning",
        content: `Source "${SOURCE_TITLE}" is not in this space yet. Publishing without this source reference. Publish the Source separately, then publish the referencing node again.`,
      });
      expect(result.publishedNodeUids).toEqual(["node-1"]);
      expect(result.failedUpsertUids).toEqual([]);
      expect(upsertCalls[0].rows.map((r) => r.source_local_id)).toContain(
        "node-1",
      );
    });

    it("upserts a source published in the same batch before the node referencing it", async () => {
      const { client, rpcCalls } = makeFakeClient({
        syncedUids: [SCHEMA_UID],
      });

      await publish(client, [
        evidenceNode(SOURCE_UID),
        makeCrossAppNode({ uid: SOURCE_UID, title: SOURCE_TITLE }),
      ]);

      const { data } = rpcCalls[0].args;
      expect(data.map((row) => row.source_local_id)).toEqual([
        SOURCE_UID,
        "node-1",
      ]);
      expect(data[1].local_reference_content).toEqual({
        sourceDocument: SOURCE_UID,
      });
      expect(mocks.renderToast).not.toHaveBeenCalled();
    });

    it("passes an imported source's RID through without looking it up in the space", async () => {
      const { client, rpcCalls, conceptLookups } = makeFakeClient({
        syncedUids: [SCHEMA_UID],
      });

      await publish(client, [evidenceNode(SOURCE_RID)]);

      expect(conceptLookups[0]).not.toContain(SOURCE_RID);
      expect(rpcCalls[0].args.data[0].local_reference_content).toEqual({
        sourceDocument: SOURCE_RID,
      });
      expect(mocks.renderToast).not.toHaveBeenCalled();
    });

    it("writes the same sourceDocument value on repeated publishes", async () => {
      const { client, rpcCalls } = makeFakeClient({
        syncedUids: [SCHEMA_UID, SOURCE_UID],
      });

      await publish(client);
      await publish(client);

      expect(rpcCalls).toHaveLength(2);
      expect(rpcCalls[1].args.data[0].local_reference_content).toEqual({
        sourceDocument: SOURCE_UID,
      });
      expect(rpcCalls[1].args.data[0].local_reference_content).toEqual(
        rpcCalls[0].args.data[0].local_reference_content,
      );
    });

    describe("when the source is published after a node naming it", () => {
      const SOURCE_SCHEMA_UID = "source-schema";
      const EVIDENCE_SCHEMA_UID = "evidence-schema";
      const evidenceTitle = `[[EVD]] - finding - [[${SOURCE_TITLE}]]`;
      const claimTitle = `[[CLM]] - about ${SOURCE_TITLE}`;
      const sourceSchema: DiscourseNode = {
        ...claimSchema,
        type: SOURCE_SCHEMA_UID,
        text: "Source",
        format: "@{content}",
      };
      const evidenceSchema: DiscourseNode = {
        ...claimSchema,
        type: EVIDENCE_SCHEMA_UID,
        text: "Evidence",
        format: "[[EVD]] - {content} - {Source}",
      };
      const sourceNode = makeCrossAppNode({
        uid: SOURCE_UID,
        title: SOURCE_TITLE,
        nodeType: SOURCE_SCHEMA_UID,
      });
      const stubTitleSearch = (pages: [string, string][]) =>
        vi.stubGlobal("window", {
          roamAlphaAPI: {
            data: {
              async: {
                q: (_query: string, text: string) =>
                  Promise.resolve(text === SOURCE_TITLE ? pages : []),
              },
            },
          },
        });

      beforeEach(() => {
        mocks.getDiscourseNodes.mockReturnValue([
          claimSchema,
          evidenceSchema,
          sourceSchema,
        ]);
      });

      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it("sets the source reference the node was first published without", async () => {
        stubTitleSearch([
          [SOURCE_UID, SOURCE_TITLE],
          ["node-1", evidenceTitle],
          ["claim-1", claimTitle],
        ]);
        const { client, rpcCalls, upsertCalls, updateCalls } = makeFakeClient({
          syncedUids: [SCHEMA_UID],
          storedConcepts: [{ source_local_id: "node-1", name: evidenceTitle }],
        });

        await publish(client);
        expect(
          rpcCalls[0].args.data[0].local_reference_content,
        ).toBeUndefined();
        expect(updateCalls).toEqual([]);

        const result = await publish(client, [sourceNode]);

        const sourceConceptId =
          rpcCalls[1].args.data.findIndex(
            (row) => row.source_local_id === SOURCE_UID,
          ) + 1;
        expect(updateCalls).toEqual([
          {
            table: "Concept",
            values: { reference_content: { sourceDocument: sourceConceptId } },
            filters: [
              ["eq", "space_id", SPACE_ID],
              ["in", "source_local_id", ["node-1"]],
              ["is", "reference_content->>sourceDocument", null],
            ],
          },
        ]);
        expect(rpcCalls).toHaveLength(2);
        expect(result.publishedNodeUids).toEqual([SOURCE_UID]);
        expect(upsertCalls[1].rows.map((r) => r.source_local_id)).not.toContain(
          "node-1",
        );
        expect(mocks.internalError).not.toHaveBeenCalled();
      });

      it("updates nothing when no page names the source", async () => {
        stubTitleSearch([
          [SOURCE_UID, SOURCE_TITLE],
          ["claim-1", claimTitle],
        ]);
        const { client, updateCalls } = makeFakeClient({
          syncedUids: [SCHEMA_UID],
        });

        await publish(client, [sourceNode]);

        expect(updateCalls).toEqual([]);
        expect(mocks.internalError).not.toHaveBeenCalled();
      });

      it("skips a node renamed since it was published", async () => {
        stubTitleSearch([
          [SOURCE_UID, SOURCE_TITLE],
          ["node-1", evidenceTitle],
        ]);
        const { client, updateCalls } = makeFakeClient({
          syncedUids: [SCHEMA_UID],
          storedConcepts: [
            {
              source_local_id: "node-1",
              name: "[[EVD]] - finding - [[@another2020]]",
            },
          ],
        });

        await publish(client, [sourceNode]);

        expect(updateCalls).toEqual([]);
        expect(mocks.internalError).not.toHaveBeenCalled();
      });

      it("restores every dependent past the response row limit, across sources, and nothing else", async () => {
        const secondSourceNode = makeCrossAppNode({
          uid: SECOND_SOURCE_UID,
          title: SECOND_SOURCE_TITLE,
          nodeType: SOURCE_SCHEMA_UID,
        });
        const dependents = (
          prefix: string,
          sourceTitle: string,
          count: number,
        ): [string, string][] =>
          Array.from({ length: count }, (_, i) => [
            `${prefix}-${i}`,
            `[[EVD]] - finding ${prefix} ${i} - [[${sourceTitle}]]`,
          ]);
        const firstDependents = dependents("first", SOURCE_TITLE, 600);
        const secondDependents = dependents("second", SECOND_SOURCE_TITLE, 401);
        const [otherSpace, alreadyReferenced, renamed] = dependents(
          "skipped",
          SOURCE_TITLE,
          3,
        );
        const pagesByText: Record<string, [string, string][]> = {
          [SOURCE_TITLE]: [
            [SOURCE_UID, SOURCE_TITLE],
            ...firstDependents,
            otherSpace,
            alreadyReferenced,
            renamed,
          ],
          [SECOND_SOURCE_TITLE]: [
            [SECOND_SOURCE_UID, SECOND_SOURCE_TITLE],
            ...secondDependents,
          ],
        };
        vi.stubGlobal("window", {
          roamAlphaAPI: {
            data: {
              async: {
                q: (_query: string, text: string) =>
                  Promise.resolve(pagesByText[text] ?? []),
              },
            },
          },
        });
        const eligible = [...firstDependents, ...secondDependents];
        expect(eligible.length).toBeGreaterThan(1000);
        const existingReference = { sourceDocument: 777 };
        const { client, rpcCalls, upsertCalls, updateCalls, storedRows } =
          makeFakeClient({
            syncedUids: [SCHEMA_UID],
            storedConcepts: [
              ...eligible.map(([uid, name]) => ({
                source_local_id: uid,
                name,
              })),
              {
                source_local_id: otherSpace[0],
                name: otherSpace[1],
                space_id: SPACE_ID + 1,
              },
              {
                source_local_id: alreadyReferenced[0],
                name: alreadyReferenced[1],
                reference_content: existingReference,
              },
              {
                source_local_id: renamed[0],
                name: "[[EVD]] - finding renamed - [[@another2020]]",
              },
            ],
          });

        const result = await publish(client, [sourceNode, secondSourceNode]);

        const conceptIdOf = (uid: string) =>
          rpcCalls[0].args.data.findIndex(
            (row) => row.source_local_id === uid,
          ) + 1;
        const referenceOf = (uid: string) =>
          storedRows.find((row) => row.source_local_id === uid)
            ?.reference_content;
        for (const [uid] of firstDependents)
          expect(referenceOf(uid)).toEqual({
            sourceDocument: conceptIdOf(SOURCE_UID),
          });
        for (const [uid] of secondDependents)
          expect(referenceOf(uid)).toEqual({
            sourceDocument: conceptIdOf(SECOND_SOURCE_UID),
          });
        expect(referenceOf(otherSpace[0])).toBeUndefined();
        expect(referenceOf(alreadyReferenced[0])).toEqual(existingReference);
        expect(referenceOf(renamed[0])).toBeUndefined();
        for (const { values } of updateCalls)
          expect(Object.keys(values)).toEqual(["reference_content"]);
        const upsertedUids = rpcCalls.flatMap((call) =>
          call.args.data.map((row) => row.source_local_id),
        );
        expect(result.publishedNodeUids.sort()).toEqual(
          [SOURCE_UID, SECOND_SOURCE_UID].sort(),
        );
        const grantedUids = upsertCalls.flatMap((call) =>
          call.rows.map((row) => row.source_local_id),
        );
        for (const [uid] of eligible) {
          expect(upsertedUids).not.toContain(uid);
          expect(grantedUids).not.toContain(uid);
        }
        expect(mocks.internalError).not.toHaveBeenCalled();
      });

      it("still publishes the source when the restore fails", async () => {
        stubTitleSearch([["node-1", evidenceTitle]]);
        const updateError = { message: "boom" };
        const { client, upsertCalls } = makeFakeClient({
          syncedUids: [SCHEMA_UID],
          storedConcepts: [{ source_local_id: "node-1", name: evidenceTitle }],
          updateError,
        });

        const result = await publish(client, [sourceNode]);

        expect(mocks.internalError).toHaveBeenCalledWith({
          error: updateError,
          type: "Restore Source References Failed",
        });
        expect(result.publishedNodeUids).toEqual([SOURCE_UID]);
        expect(upsertCalls[0].rows.map((r) => r.source_local_id)).toContain(
          SOURCE_UID,
        );
      });
    });
  });
});
