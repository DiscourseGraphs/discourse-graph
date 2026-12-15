import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createBlock: vi.fn(),
  getBasicTreeByParentUid: vi.fn(),
  getBlockProps: vi.fn(),
  getPageUidByPageTitle: vi.fn(),
  internalError: vi.fn(),
  invalidateDiscourseNodeTypeCaches: vi.fn(),
  readAllLegacyDiscourseNodeSettings: vi.fn(),
  readAllLegacyFeatureFlags: vi.fn(),
  readAllLegacyGlobalSettings: vi.fn(),
  readAllLegacyPersonalSettings: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  setBlockPropsAsync: vi.fn(),
}));

vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: mocks.getPageUidByPageTitle,
}));
vi.mock("roamjs-components/writes", () => ({
  createBlock: mocks.createBlock,
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: mocks.getBasicTreeByParentUid,
}));
vi.mock("~/utils/getBlockProps", () => ({
  default: mocks.getBlockProps,
}));
vi.mock("~/utils/setBlockProps", () => ({
  setBlockPropsAsync: mocks.setBlockPropsAsync,
}));
vi.mock("~/utils/extensionSettings", () => ({
  getSetting: mocks.getSetting,
  setSetting: mocks.setSetting,
}));
vi.mock("~/utils/internalError", () => ({
  default: mocks.internalError,
}));
vi.mock("~/utils/discourseNodeTypeCache", () => ({
  invalidateDiscourseNodeTypeCaches: mocks.invalidateDiscourseNodeTypeCaches,
}));
vi.mock("~/components/settings/utils/accessors", () => ({
  getNodeTypePages: () => window.roamAlphaAPI.data.async.fast.q(""),
  LEGACY_SOURCED_FEATURE_FLAG_KEYS: ["Enable left sidebar"],
  readAllLegacyDiscourseNodeSettings: mocks.readAllLegacyDiscourseNodeSettings,
  readAllLegacyFeatureFlags: mocks.readAllLegacyFeatureFlags,
  readAllLegacyGlobalSettings: mocks.readAllLegacyGlobalSettings,
  readAllLegacyPersonalSettings: mocks.readAllLegacyPersonalSettings,
  getValidPersonalProps: (props: Record<string, unknown>) =>
    Object.keys(props ?? {}).length > 0 ? props : undefined,
}));

import {
  migrateGraphLevel,
  migratePersonalSettings,
} from "~/components/settings/utils/migrateLegacyToBlockProps";
import {
  DiscourseNodeSchema,
  FeatureFlagsSchema,
  GlobalSettingsSchema,
  PersonalSettingsSchema,
} from "~/components/settings/utils/zodSchema";
import discourseConfigRef from "~/utils/discourseConfigRef";

const GRAPH_BLOCK_UIDS = {
  "Feature Flags": "feature-flags-uid",
  Global: "global-uid",
};
const MARKER_WRITE = {
  parentUid: "settings-page-uid",
  node: { text: "Block props migrated v2" },
};

const writtenProps = (uid: string): Record<string, unknown> | undefined =>
  mocks.setBlockPropsAsync.mock.calls.find(
    ([writtenUid]) => writtenUid === uid,
  )?.[1] as Record<string, unknown> | undefined;

const droppedValueReports = (): unknown[] =>
  mocks.internalError.mock.calls
    .map(([report]) => report as { error: unknown; context: unknown })
    .filter(
      ({ error }) =>
        typeof error === "string" &&
        error.startsWith("Dropped invalid legacy setting"),
    )
    .map(({ context }) => {
      const { label, path } = context as { label: string; path: string };
      return { label, path };
    });

describe("legacy settings migration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPageUidByPageTitle.mockReturnValue("settings-page-uid");
    mocks.readAllLegacyFeatureFlags.mockReturnValue({});
    mocks.readAllLegacyGlobalSettings.mockReturnValue({});
    mocks.readAllLegacyPersonalSettings.mockReturnValue({});
    mocks.getBlockProps.mockImplementation((uid: string) =>
      uid === "feature-flags-uid" ? FeatureFlagsSchema.parse({}) : {},
    );
    mocks.setBlockPropsAsync.mockResolvedValue({});
    mocks.setSetting.mockResolvedValue(undefined);
    mocks.getSetting.mockReturnValue(false);
    mocks.getBasicTreeByParentUid.mockReturnValue([]);
    discourseConfigRef.tree = [];
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        data: { async: { fast: { q: vi.fn().mockResolvedValue([]) } } },
        user: { uid: () => "user-uid" },
      },
    };
  });

  it("revalidates an old graph marker and does not complete when a write fails", async () => {
    mocks.setBlockPropsAsync.mockRejectedValue(new Error("write failed"));

    await migrateGraphLevel({
      "Block props migrated": "old-marker-uid",
      "Feature Flags": "feature-flags-uid",
      Global: "global-uid",
    });

    expect(mocks.createBlock).not.toHaveBeenCalled();
    expect(mocks.invalidateDiscourseNodeTypeCaches).not.toHaveBeenCalled();
    expect(mocks.internalError).toHaveBeenCalledWith(
      expect.objectContaining({ type: "DG Block Props Migration" }),
    );
  });

  it("records a versioned graph marker after revalidating an old marker", async () => {
    await migrateGraphLevel({
      "Block props migrated": "old-marker-uid",
      "Feature Flags": "feature-flags-uid",
      Global: "global-uid",
    });

    expect(mocks.createBlock).toHaveBeenCalledWith({
      parentUid: "settings-page-uid",
      node: { text: "Block props migrated v2" },
    });
    expect(mocks.invalidateDiscourseNodeTypeCaches).toHaveBeenCalledOnce();
  });

  it("migrates the rest of Global when one value is invalid, defaulting it and reporting its path", async () => {
    mocks.readAllLegacyGlobalSettings.mockReturnValue({
      Trigger: 123,
      "Canvas page format": "Boards/*",
    });
    mocks.getBlockProps.mockImplementation((uid: string) => {
      if (uid === "feature-flags-uid") return FeatureFlagsSchema.parse({});
      if (uid === "global-uid") return GlobalSettingsSchema.parse({});
      return {};
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("global-uid")).toEqual(
      GlobalSettingsSchema.parse({ "Canvas page format": "Boards/*" }),
    );
    expect(mocks.createBlock).toHaveBeenCalledWith(MARKER_WRITE);
    expect(droppedValueReports()).toEqual([
      { label: "Global", path: "Trigger" },
    ]);
  });

  it("keeps the other relations when one relation is invalid", async () => {
    const relation = (label: string) => ({
      label,
      source: "_EVD-node",
      destination: "_CLM-node",
      complement: "",
      ifConditions: [],
    });
    mocks.readAllLegacyGlobalSettings.mockReturnValue({
      Relations: {
        "supports-uid": relation("Supports"),
        "broken-uid": { label: "Broken", source: 5, destination: "_CLM-node" },
        "informs-uid": relation("Informs"),
      },
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("global-uid")?.Relations).toEqual({
      "supports-uid": relation("Supports"),
      "informs-uid": relation("Informs"),
    });
    expect(mocks.createBlock).toHaveBeenCalledWith(MARKER_WRITE);
    expect(droppedValueReports()).toEqual([
      { label: "Global", path: "Relations > broken-uid" },
    ]);
  });

  it("drops only the invalid field or list entry inside a nested setting", async () => {
    mocks.readAllLegacyGlobalSettings.mockReturnValue({
      Export: { "Link type": "link type", "Max filename length": 80 },
      "Suggestive mode": {
        "Page groups": [
          { name: "Kept", pages: ["Page A"] },
          { name: 5, pages: [] },
          { name: "Also kept", pages: [] },
          { name: 6, pages: [] },
        ],
      },
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("global-uid")).toEqual(
      GlobalSettingsSchema.parse({
        Export: { "Max filename length": 80 },
        "Suggestive mode": {
          "Page groups": [
            { name: "Kept", pages: ["Page A"] },
            { name: "Also kept", pages: [] },
          ],
        },
      }),
    );
    expect(droppedValueReports()).toEqual([
      { label: "Global", path: "Export > Link type" },
      { label: "Global", path: "Suggestive mode > Page groups > 1" },
      { label: "Global", path: "Suggestive mode > Page groups > 3" },
    ]);
  });

  it("drops only the relation whose value is undefined", async () => {
    const relation = (label: string) => ({
      label,
      source: "_EVD-node",
      destination: "_CLM-node",
      complement: "",
      ifConditions: [],
    });
    mocks.readAllLegacyGlobalSettings.mockReturnValue({
      Relations: {
        "r1-uid": relation("Supports"),
        "r2-uid": undefined,
        "r3-uid": relation("Informs"),
      },
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("global-uid")?.Relations).toEqual({
      "r1-uid": relation("Supports"),
      "r3-uid": relation("Informs"),
    });
    expect(droppedValueReports()).toEqual([
      { label: "Global", path: "Relations > r2-uid" },
    ]);
  });

  it("drops only the page whose value is undefined", async () => {
    mocks.readAllLegacyGlobalSettings.mockReturnValue({
      "Suggestive mode": {
        "Page groups": [{ name: "Group", pages: ["x", undefined, "y"] }],
      },
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("global-uid")?.["Suggestive mode"]).toEqual(
      expect.objectContaining({
        "Page groups": [{ name: "Group", pages: ["x", "y"] }],
      }),
    );
    expect(droppedValueReports()).toEqual([
      {
        label: "Global",
        path: "Suggestive mode > Page groups > 0 > pages > 1",
      },
    ]);
  });

  it("keeps a node type whose query has one malformed condition", async () => {
    const clause = {
      type: "clause",
      source: "node",
      relation: "has title",
      target: "/^\\[\\[CLM\\]\\]/",
    };
    vi.mocked(window.roamAlphaAPI.data.async.fast.q).mockResolvedValue([
      ["claim-uid", "discourse-graph/nodes/Claim"],
    ]);
    mocks.readAllLegacyDiscourseNodeSettings.mockReturnValue({
      text: "Claim",
      type: "claim-uid",
      format: "[[CLM]] - {content}",
      index: {
        conditions: [clause, { uid: "stray", type: "note", conditions: [] }],
      },
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("claim-uid")).toEqual(
      DiscourseNodeSchema.parse({
        text: "Claim",
        type: "claim-uid",
        format: "[[CLM]] - {content}",
        index: { conditions: [clause] },
      }),
    );
    expect(droppedValueReports()).toEqual([
      { label: "Discourse Node (Claim)", path: "index > conditions > 1" },
    ]);
    expect(mocks.createBlock).toHaveBeenCalledWith(MARKER_WRITE);
  });

  it("migrates an unreadable node type page with defaults and reports it", async () => {
    vi.mocked(window.roamAlphaAPI.data.async.fast.q).mockResolvedValue([
      ["claim-uid", "discourse-graph/nodes/Claim"],
      ["stray-uid", "discourse-graph/nodes/x"],
    ]);
    mocks.readAllLegacyDiscourseNodeSettings.mockImplementation(
      (uid: string, text: string) =>
        uid === "claim-uid" ? { text, type: uid } : undefined,
    );

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("claim-uid")).toEqual(
      DiscourseNodeSchema.parse({ text: "Claim", type: "claim-uid" }),
    );
    expect(writtenProps("stray-uid")).toEqual(
      DiscourseNodeSchema.parse({ text: "x", type: "stray-uid" }),
    );
    expect(mocks.internalError).toHaveBeenCalledWith(
      expect.objectContaining({
        error: "Legacy discourse node data unreadable: x",
      }),
    );
    expect(mocks.createBlock).toHaveBeenCalledWith(MARKER_WRITE);
  });

  it("keeps the valid props of a node type page with no legacy tree and defaults only the invalid key", async () => {
    vi.mocked(window.roamAlphaAPI.data.async.fast.q).mockResolvedValue([
      ["stray-uid", "discourse-graph/nodes/x"],
    ]);
    mocks.readAllLegacyDiscourseNodeSettings.mockReturnValue(undefined);
    mocks.getBlockProps.mockImplementation((uid: string) => {
      if (uid === "feature-flags-uid") return FeatureFlagsSchema.parse({});
      if (uid === "stray-uid") {
        return {
          format: "[[X]] - {content}",
          specification: [
            {
              type: "clause",
              source: "node",
              relation: "has title",
              target: "x",
            },
          ],
        };
      }
      return {};
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);

    expect(writtenProps("stray-uid")).toEqual(
      DiscourseNodeSchema.parse({
        text: "x",
        type: "stray-uid",
        format: "[[X]] - {content}",
      }),
    );
    expect(droppedValueReports()).toEqual([
      { label: "Discourse Node (x)", path: "specification" },
    ]);
  });

  it("writes the marker on the next load after a write failure", async () => {
    mocks.setBlockPropsAsync.mockRejectedValueOnce(new Error("write failed"));

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);
    expect(mocks.createBlock).not.toHaveBeenCalled();

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);
    expect(mocks.createBlock).toHaveBeenCalledWith(MARKER_WRITE);
  });

  it("loads the legacy config tree before either migration reads legacy settings", async () => {
    const legacyTree = [{ text: "grammar", uid: "grammar-uid", children: [] }];
    mocks.getBasicTreeByParentUid.mockReturnValue(legacyTree);
    const treesSeen: unknown[] = [];
    mocks.readAllLegacyFeatureFlags.mockImplementation(() => {
      treesSeen.push(discourseConfigRef.tree);
      return {};
    });
    mocks.readAllLegacyPersonalSettings.mockImplementation(() => {
      treesSeen.push(discourseConfigRef.tree);
      return {};
    });

    await migrateGraphLevel(GRAPH_BLOCK_UIDS);
    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(treesSeen).toEqual([legacyTree, legacyTree]);
    expect(mocks.getBasicTreeByParentUid).toHaveBeenCalledOnce();
  });

  it("does not read the legacy config tree when both migrations already ran", async () => {
    mocks.getSetting.mockReturnValue(true);

    await migrateGraphLevel({
      ...GRAPH_BLOCK_UIDS,
      "Block props migrated v2": "marker-uid",
    });
    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(mocks.getBasicTreeByParentUid).not.toHaveBeenCalled();
  });

  it("uses a versioned personal marker before enabling props", async () => {
    mocks.getSetting.mockReturnValue(false);

    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(mocks.getSetting).toHaveBeenCalledWith(
      "dg-personal-settings-migrated-v2",
      false,
    );
    expect(mocks.setSetting).toHaveBeenCalledWith(
      "dg-personal-settings-migrated-v2",
      true,
    );
  });

  it("does not mark personal settings ready when their props write fails", async () => {
    mocks.setBlockPropsAsync.mockRejectedValue(new Error("write failed"));

    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it("waits for the personal props write before marking the user ready", async () => {
    let finishWrite!: () => void;
    mocks.setBlockPropsAsync.mockReturnValue(
      new Promise<void>((resolve) => {
        finishWrite = resolve;
      }),
    );

    const migration = migratePersonalSettings({
      "user-uid": "personal-settings-uid",
    });
    expect(mocks.setSetting).not.toHaveBeenCalled();

    finishWrite();
    await migration;

    expect(mocks.setSetting).toHaveBeenCalledWith(
      "dg-personal-settings-migrated-v2",
      true,
    );
  });

  it("seeds a re-run personal migration with the graph's existing personal props", async () => {
    const personalProps = PersonalSettingsSchema.parse({
      "Reified relation triples": true,
    });
    mocks.getBlockProps.mockImplementation((uid: string) =>
      uid === "personal-settings-uid" ? personalProps : {},
    );

    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(mocks.readAllLegacyPersonalSettings).toHaveBeenCalledWith(
      personalProps,
    );
  });

  it("uses schema defaults when the personal block has no valid props", async () => {
    await migratePersonalSettings({ "user-uid": "personal-settings-uid" });

    expect(mocks.readAllLegacyPersonalSettings).toHaveBeenCalledWith(undefined);
  });
});
