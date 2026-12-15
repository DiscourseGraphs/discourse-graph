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
  isProductDiagnosticsDisabled,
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
  let personalOptOut: boolean;
  let legacyOptOut: boolean;
  const pull = vi.fn();

  beforeEach(() => {
    currentUser = "user-a";
    includePersonalBlock = true;
    migratedUsers = new Set(["user-a"]);
    personalOptOut = false;
    legacyOptOut = true;
    vi.mocked(getSetting).mockImplementation((key, defaultValue) => {
      if (key === PERSONAL_MIGRATION_MARKER) {
        return migratedUsers.has(currentUser);
      }
      // The old marker cannot prove the previous fire-and-forget writes succeeded.
      if (key === "dg-personal-settings-migrated") return true;
      if (key === "disallow-diagnostics") return legacyOptOut;
      return defaultValue;
    });
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => currentUser },
        pull,
      },
    };
    pull.mockReset();
    pull.mockImplementation(() => ({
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
                ":block/props": {
                  "Disable product diagnostics": personalOptOut,
                },
              },
            ]
          : []),
      ],
    }));
  });

  it.each([
    [true, true],
    [false, false],
  ])(
    "follows the legacy opt-out without reading block props while this user's personal migration has not completed (opted out: %s)",
    (optedOut, expectedDisabled) => {
      migratedUsers = new Set();
      legacyOptOut = optedOut;

      expect(isProductDiagnosticsDisabled()).toBe(expectedDisabled);
      expect(pull).not.toHaveBeenCalled();
    },
  );

  it("reads personal settings from block props whether or not the personal marker exists", () => {
    migratedUsers = new Set();

    expect(
      bulkReadSettings().personalSettings[
        PERSONAL_KEYS.disableProductDiagnostics
      ],
    ).toBe(false);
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

  it.each([
    [false, false],
    [true, true],
  ])(
    "follows the user's block props once their personal migration completes (opted out: %s)",
    (optedOut, expectedDisabled) => {
      personalOptOut = optedOut;
      legacyOptOut = !optedOut;

      expect(isProductDiagnosticsDisabled()).toBe(expectedDisabled);
    },
  );
});
