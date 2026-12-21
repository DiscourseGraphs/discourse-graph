import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: vi.fn() }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));

import { getSetting } from "~/utils/extensionSettings";
import {
  bulkReadSettings,
  getPersonalSetting,
  readAllLegacyPersonalSettings,
} from "~/components/settings/utils/accessors";
import {
  GRAPH_MIGRATION_MARKER,
  PERSONAL_MIGRATION_MARKER,
} from "~/components/settings/utils/migrationMarkers";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";
import { PersonalSettingsSchema } from "~/components/settings/utils/zodSchema";

describe("personal settings migration readiness", () => {
  let currentUser: string;
  let includePersonalBlock: boolean;
  let migratedUsers: Set<string>;

  beforeEach(() => {
    currentUser = "user-a";
    includePersonalBlock = true;
    migratedUsers = new Set(["user-a"]);
    vi.mocked(getSetting).mockImplementation((key, defaultValue) => {
      if (key === PERSONAL_MIGRATION_MARKER) {
        return migratedUsers.has(currentUser);
      }
      // The old marker cannot prove the previous fire-and-forget writes succeeded.
      if (key === "dg-personal-settings-migrated") return true;
      if (key === "disallow-diagnostics") return true;
      return defaultValue;
    });
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => currentUser },
        pull: () => ({
          ":block/children": [
            { ":block/string": GRAPH_MIGRATION_MARKER },
            {
              ":block/string": "Global",
              ":block/props": { Trigger: "props-trigger" },
            },
            ...(includePersonalBlock
              ? [
                  {
                    ":block/string": currentUser,
                    ":block/props": { "Disable product diagnostics": false },
                  },
                ]
              : []),
          ],
        }),
      },
    };
  });

  it.each([true, false])(
    "preserves a collaborator's startup opt-out before migration (personal block exists: %s)",
    (hasPersonalBlock) => {
      expect(
        bulkReadSettings().personalSettings[
          PERSONAL_KEYS.disableProductDiagnostics
        ],
      ).toBe(false);

      currentUser = "user-b";
      includePersonalBlock = hasPersonalBlock;
      const settings = bulkReadSettings();

      expect(settings.graphSettingsMigrated).toBe(true);
      expect(settings.globalSettings.Trigger).toBe("props-trigger");
      expect(
        settings.personalSettings[PERSONAL_KEYS.disableProductDiagnostics],
      ).toBe(true);
      expect(
        getPersonalSetting([PERSONAL_KEYS.disableProductDiagnostics]),
      ).toBe(true);
    },
  );

  it("switches to personal props only after that user's migration succeeds", () => {
    currentUser = "user-b";
    expect(getPersonalSetting([PERSONAL_KEYS.disableProductDiagnostics])).toBe(
      true,
    );

    migratedUsers.add(currentUser);

    expect(getPersonalSetting([PERSONAL_KEYS.disableProductDiagnostics])).toBe(
      false,
    );
  });

  it("fills keys missing from a reset extension store with the given graph values", () => {
    const graphValues = PersonalSettingsSchema.parse({
      [PERSONAL_KEYS.reifiedRelationTriples]: false,
      [PERSONAL_KEYS.query]: { "Default page size": 50 },
    });

    const legacy = readAllLegacyPersonalSettings(graphValues);

    expect(legacy[PERSONAL_KEYS.reifiedRelationTriples]).toBe(false);
    expect(legacy[PERSONAL_KEYS.query]).toMatchObject({
      "Default page size": 50,
    });
    // Keys still present in the extension store keep winning.
    expect(legacy[PERSONAL_KEYS.disableProductDiagnostics]).toBe(true);
  });
});
