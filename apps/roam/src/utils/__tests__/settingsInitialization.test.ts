import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoamBasicNode } from "roamjs-components/types";

const mocks = vi.hoisted(() => ({
  getBasicTreeByParentUid: vi.fn(),
  getBlockProps: vi.fn(),
  getShallowTreeByParentUid: vi.fn(),
  setBlockPropsAsync: vi.fn(),
  internalError: vi.fn(),
  migrateGraphLevel: vi.fn(),
  migratePersonalSettings: vi.fn(),
  getStoredRelationsEnabled: vi.fn(),
}));

vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: () => "settings-page",
}));
vi.mock("roamjs-components/queries/getShallowTreeByParentUid", () => ({
  default: mocks.getShallowTreeByParentUid,
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: mocks.getBasicTreeByParentUid,
}));
vi.mock("roamjs-components/writes", () => ({
  createPage: vi.fn(),
  createBlock: vi.fn(),
}));
vi.mock("~/utils/getBlockProps", () => ({ default: mocks.getBlockProps }));
vi.mock("~/utils/setBlockProps", () => ({
  setBlockPropsAsync: mocks.setBlockPropsAsync,
}));
vi.mock("~/utils/internalError", () => ({ default: mocks.internalError }));
vi.mock("~/utils/discourseConfigRef", () => ({
  default: { tree: [{ text: "grammar" }] },
}));
vi.mock("~/components/settings/utils/accessors", () => ({
  getLegacyStoredRelationsEnabled: mocks.getStoredRelationsEnabled,
}));
vi.mock("~/components/settings/utils/migrateLegacyToBlockProps", () => ({
  migrateGraphLevel: mocks.migrateGraphLevel,
  migratePersonalSettings: mocks.migratePersonalSettings,
}));

import { initSchema } from "~/components/settings/utils/init";
import discourseConfigRef from "~/utils/discourseConfigRef";
import {
  FeatureFlagsSchema,
  GlobalSettingsSchema,
  PersonalSettingsSchema,
} from "~/components/settings/utils/zodSchema";
import DEFAULT_RELATIONS_BLOCK_PROPS from "~/components/settings/data/defaultRelationsBlockProps";

const block = (text: string, uid = text): RoamBasicNode => ({
  text,
  uid,
  children: [],
});

describe("settings initialization before migration", () => {
  let props: Record<string, Record<string, unknown>>;

  beforeEach(() => {
    vi.resetAllMocks();
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: { user: { uid: () => "user-uid" } },
    };
    discourseConfigRef.tree = [block("grammar")];
    const trees: Record<string, RoamBasicNode[]> = {
      "settings-page": [
        block("Feature Flags"),
        block("Global"),
        block("user-uid"),
        block("trigger"),
        block("grammar"),
        block("export"),
        block("Suggestive Mode"),
        block("Left Sidebar"),
      ],
      trigger: [block("\\")],
      grammar: [block("relations")],
      relations: [block("Informs", "real-relation-uid")],
      export: [block("max filename length")],
      "max filename length": [block("64")],
      "Suggestive Mode": [block("Page Groups")],
      "Left Sidebar": [block("Global-Section")],
      "Global-Section": [block("Children")],
    };
    mocks.getShallowTreeByParentUid.mockImplementation(
      (uid: string) => trees[uid] ?? [],
    );
    props = {
      "Feature Flags": FeatureFlagsSchema.parse({}),
      Global: GlobalSettingsSchema.parse({ Relations: {} }),
      "user-uid": PersonalSettingsSchema.parse({}),
    };
    mocks.getBlockProps.mockImplementation((uid: string) => props[uid]);
    mocks.setBlockPropsAsync.mockResolvedValue({});
  });

  it.each(["Feature Flags", "Global", "user-uid", "relation reconciliation"])(
    "waits for %s writes before starting migration",
    async (section) => {
      if (section === "relation reconciliation") {
        props.Global.Relations = DEFAULT_RELATIONS_BLOCK_PROPS;
      } else {
        props[section] = {};
      }
      let finishWrite!: () => void;
      let pendingWrite = true;
      mocks.setBlockPropsAsync.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishWrite = () => {
            pendingWrite = false;
            resolve();
          };
        }),
      );
      mocks.migrateGraphLevel.mockImplementation(() => {
        expect(pendingWrite).toBe(false);
        return Promise.resolve();
      });

      const initialization = initSchema();
      await vi.waitFor(() =>
        expect(mocks.setBlockPropsAsync).toHaveBeenCalled(),
      );
      expect(mocks.migrateGraphLevel).not.toHaveBeenCalled();
      expect(mocks.migratePersonalSettings).not.toHaveBeenCalled();
      if (section === "relation reconciliation") {
        const expectedRelations = { ...DEFAULT_RELATIONS_BLOCK_PROPS };
        delete expectedRelations["_INFO-rel"];
        expectedRelations["real-relation-uid"] =
          DEFAULT_RELATIONS_BLOCK_PROPS["_INFO-rel"];
        expect(mocks.setBlockPropsAsync).toHaveBeenCalledWith(
          "Global",
          { Relations: expectedRelations },
          false,
        );
      }

      finishWrite();
      await initialization;

      expect(mocks.migrateGraphLevel).toHaveBeenCalledOnce();
      expect(mocks.migratePersonalSettings).toHaveBeenCalledOnce();
    },
  );

  it.each(["defaults", "relation reconciliation"])(
    "skips migration after a failed %s save and retries on the next load",
    async (section) => {
      if (section === "defaults") props["user-uid"] = {};
      else props.Global.Relations = DEFAULT_RELATIONS_BLOCK_PROPS;
      const error = new Error("save failed");
      mocks.setBlockPropsAsync.mockRejectedValueOnce(error);

      const result = await initSchema();

      expect(result.blockUids["user-uid"]).toBe("user-uid");
      expect(mocks.internalError).toHaveBeenCalledWith(
        expect.objectContaining({
          error,
          type: "DG Block Props Initialization",
        }),
      );
      expect(mocks.migrateGraphLevel).not.toHaveBeenCalled();
      expect(mocks.migratePersonalSettings).not.toHaveBeenCalled();

      await initSchema();

      expect(mocks.migrateGraphLevel).toHaveBeenCalledOnce();
      expect(mocks.migratePersonalSettings).toHaveBeenCalledOnce();
    },
  );

  it.each([false, true])(
    "seeds an empty personal block with the resolved stored relations choice (%s)",
    async (storedRelationsEnabled) => {
      props["user-uid"] = {};
      mocks.getStoredRelationsEnabled.mockReturnValue(storedRelationsEnabled);

      await initSchema();

      expect(mocks.setBlockPropsAsync).toHaveBeenCalledWith(
        "user-uid",
        {
          ...PersonalSettingsSchema.parse({}),
          "Reified relation triples": storedRelationsEnabled,
        },
        false,
      );
    },
  );

  it("leaves a valid personal block untouched", async () => {
    await initSchema();

    expect(mocks.getStoredRelationsEnabled).not.toHaveBeenCalled();
    expect(mocks.setBlockPropsAsync).not.toHaveBeenCalledWith(
      "user-uid",
      expect.anything(),
      false,
    );
  });

  it("loads the legacy config tree before migrating when nothing has read it yet", async () => {
    const legacyTree = [block("trigger"), block("grammar")];
    discourseConfigRef.tree = [];
    mocks.getBasicTreeByParentUid.mockImplementation((uid: string) =>
      uid === "settings-page" ? legacyTree : [],
    );
    const treesSeenByMigration: RoamBasicNode[][] = [];
    mocks.migrateGraphLevel.mockImplementation(() => {
      treesSeenByMigration.push(discourseConfigRef.tree);
      return Promise.resolve();
    });
    mocks.migratePersonalSettings.mockImplementation(() => {
      treesSeenByMigration.push(discourseConfigRef.tree);
      return Promise.resolve();
    });

    await initSchema();

    expect(treesSeenByMigration).toEqual([legacyTree, legacyTree]);
  });
});
