import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: vi.fn() }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));

import { getSetting } from "~/utils/extensionSettings";
import { getStoredRelationsEnabled } from "~/utils/storedRelations";
import {
  GRAPH_MIGRATION_MARKER,
  PERSONAL_MIGRATION_MARKER,
} from "~/components/settings/utils/migrationMarkers";

const BEFORE_CUTOFF = Date.parse("2025-07-16T00:00:00.000Z");
const AFTER_CUTOFF = Date.parse("2026-04-01T00:00:00.000Z");

const stubGraph = ({
  graphMigrated,
  migrated,
  extensionValue,
  blockValue,
  createdAt = BEFORE_CUTOFF,
}: {
  graphMigrated: boolean;
  migrated: boolean;
  extensionValue?: boolean;
  blockValue?: boolean | null;
  createdAt?: number;
}): void => {
  vi.mocked(getSetting).mockImplementation((key, defaultValue) => {
    if (key === PERSONAL_MIGRATION_MARKER) return migrated;
    if (key === "use-reified-relations" && extensionValue !== undefined)
      return extensionValue;
    return defaultValue;
  });
  vi.stubGlobal("window", {
    roamAlphaAPI: {
      user: { uid: () => "user-uid" },
      pull: () => ({
        ":create/time": createdAt,
        ":block/children": [
          ...(graphMigrated
            ? [{ ":block/string": GRAPH_MIGRATION_MARKER }]
            : []),
          ...(blockValue === undefined
            ? []
            : [
                {
                  ":block/string": "user-uid",
                  ":block/props":
                    blockValue === null
                      ? { "Text selection popup": true }
                      : { "Reified relation triples": blockValue },
                },
              ]),
        ],
      }),
    },
  });
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getStoredRelationsEnabled", () => {
  it("reads the personal block over a stale extension setting", () => {
    stubGraph({
      graphMigrated: true,
      migrated: true,
      blockValue: true,
      extensionValue: false,
    });
    expect(getStoredRelationsEnabled()).toBe(true);
  });

  it.each([true, false])(
    "keeps the block choice (%s) after a re-added dev extension clears the marker",
    (blockValue) => {
      stubGraph({ graphMigrated: true, migrated: false, blockValue });
      expect(getStoredRelationsEnabled()).toBe(blockValue);
    },
  );

  it("lets an unmigrated collaborator's old-store value win over block defaults", () => {
    stubGraph({
      graphMigrated: true,
      migrated: false,
      blockValue: true,
      extensionValue: false,
    });
    expect(getStoredRelationsEnabled()).toBe(false);
  });

  it.each([
    [BEFORE_CUTOFF, false],
    [AFTER_CUTOFF, true],
  ])(
    "uses the install default for a user with no block or old-store value (created %d)",
    (createdAt, expected) => {
      stubGraph({ graphMigrated: true, migrated: false, createdAt });
      expect(getStoredRelationsEnabled()).toBe(expected);
    },
  );

  it("reads the old store on a graph that has not migrated", () => {
    stubGraph({
      graphMigrated: false,
      migrated: true,
      blockValue: false,
      extensionValue: true,
    });
    expect(getStoredRelationsEnabled()).toBe(true);
  });

  it("uses the install default when the user's block lacks the key", () => {
    stubGraph({ graphMigrated: true, migrated: false, blockValue: null });
    expect(getStoredRelationsEnabled()).toBe(false);
  });
});
