import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoamBasicNode } from "roamjs-components/types";

const mocks = vi.hoisted(() => ({ getBasicTreeByParentUid: vi.fn() }));

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: vi.fn() }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: mocks.getBasicTreeByParentUid,
}));

import { getSetting } from "~/utils/extensionSettings";
import discourseConfigRef from "~/utils/discourseConfigRef";
import {
  bulkReadSettings,
  getDiscourseNodeSetting,
} from "~/components/settings/utils/accessors";
import {
  GRAPH_MIGRATION_MARKER,
  PERSONAL_MIGRATION_MARKER,
} from "~/components/settings/utils/migrationMarkers";
import {
  DISCOURSE_NODE_KEYS,
  PERSONAL_KEYS,
} from "~/components/settings/utils/settingKeys";
import { GlobalSettingsSchema } from "~/components/settings/utils/zodSchema";

const NODE_PAGE_UID = "node-page-uid";
const REMOVED_STORE_FLAG = "Use new settings store";

const legacySetting = (text: string, value: string): RoamBasicNode => ({
  text,
  uid: `${text}-uid`,
  children: [{ text: value, uid: `${text}-value-uid`, children: [] }],
});

describe("graph settings migration readiness", () => {
  let graphMigrated: boolean;
  let storedFeatureFlags: Record<string, boolean>;
  let storedGlobal: Record<string, unknown>;

  beforeEach(() => {
    graphMigrated = true;
    storedFeatureFlags = {};
    storedGlobal = { Trigger: "props-trigger" };
    discourseConfigRef.tree = [legacySetting("trigger", "legacy-trigger")];
    mocks.getBasicTreeByParentUid.mockImplementation((uid: string) =>
      uid === NODE_PAGE_UID ? [legacySetting("Format", "legacy-format")] : [],
    );
    vi.mocked(getSetting).mockImplementation((key, defaultValue) => {
      if (key === PERSONAL_MIGRATION_MARKER) return true;
      if (key === "disallow-diagnostics") return true;
      return defaultValue;
    });
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => "user-a" },
        pull: (_pattern: string, [attribute]: [string, string]) =>
          attribute === ":block/uid"
            ? {
                ":block/props": {
                  text: "Claim",
                  type: NODE_PAGE_UID,
                  format: "props-format",
                },
              }
            : {
                ":block/children": [
                  {
                    ":block/string": "Feature Flags",
                    ":block/props": storedFeatureFlags,
                  },
                  {
                    ":block/string": "Global",
                    ":block/props": storedGlobal,
                  },
                  {
                    ":block/string": "user-a",
                    ":block/props": { "Disable product diagnostics": false },
                  },
                  ...(graphMigrated
                    ? [{ ":block/string": GRAPH_MIGRATION_MARKER }]
                    : []),
                ],
              },
      },
    };
  });

  it.each([
    ["is missing", {}],
    ["is stored as false", { [REMOVED_STORE_FLAG]: false }],
    ["is stored as true", { [REMOVED_STORE_FLAG]: true }],
  ])(
    "reads block props on a migrated graph when the removed store flag %s",
    (_state, featureFlags) => {
      storedFeatureFlags = featureFlags;

      const settings = bulkReadSettings();

      expect(settings.featureFlags).not.toHaveProperty(REMOVED_STORE_FLAG);
      expect(settings.globalSettings.Trigger).toBe("props-trigger");
      expect(
        settings.personalSettings[PERSONAL_KEYS.disableProductDiagnostics],
      ).toBe(false);
      expect(
        getDiscourseNodeSetting(NODE_PAGE_UID, [DISCOURSE_NODE_KEYS.format]),
      ).toBe("props-format");
    },
  );

  it.each([
    ["is missing", {}],
    ["is stored as true", { [REMOVED_STORE_FLAG]: true }],
  ])(
    "reads block props before the graph migration marker exists when the removed store flag %s",
    (_state, featureFlags) => {
      graphMigrated = false;
      storedFeatureFlags = featureFlags;

      const settings = bulkReadSettings();

      expect(settings.globalSettings.Trigger).toBe("props-trigger");
      expect(
        getDiscourseNodeSetting(NODE_PAGE_UID, [DISCOURSE_NODE_KEYS.format]),
      ).toBe("props-format");
    },
  );

  it("reads defaults where a failed migration wrote nothing", () => {
    graphMigrated = false;
    storedFeatureFlags = { "Enable left sidebar": true };
    storedGlobal = {};

    const settings = bulkReadSettings();

    expect(settings.featureFlags["Enable left sidebar"]).toBe(true);
    expect(settings.globalSettings).toEqual(GlobalSettingsSchema.parse({}));
  });
});
