import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoamBasicNode } from "roamjs-components/types";
import type { SettingsSnapshot } from "~/components/settings/utils/accessors";
import type { DiscourseRelation } from "~/utils/getDiscourseRelations";

const mocks = vi.hoisted(() => ({
  bulkReadSettings: vi.fn(),
  getAllRelations: vi.fn(),
}));

vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: mocks.bulkReadSettings,
  getAllRelations: mocks.getAllRelations,
}));
vi.mock("~/utils/storedRelations", () => ({
  getStoredRelationsEnabled: () => true,
}));

import discourseConfigRef from "~/utils/discourseConfigRef";
import getDiscourseRelations from "~/utils/getDiscourseRelations";

const block = (
  text: string,
  children: RoamBasicNode[] = [],
): RoamBasicNode => ({ text, uid: `${text}-uid`, children });

const PROPS_RELATION: DiscourseRelation = {
  id: "props-relation",
  label: "Supports",
  source: "EVD",
  destination: "CLM",
  complement: "Supported By",
  triples: [],
};

const LEGACY_RELATION: DiscourseRelation = {
  id: "Informs-uid",
  label: "Informs",
  source: "EVD",
  destination: "QUE",
  complement: "Informed By",
  triples: [],
};

describe("getDiscourseRelations store selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAllRelations.mockReturnValue([PROPS_RELATION]);
    discourseConfigRef.tree = [
      block("grammar", [
        block("relations", [
          block("Informs", [
            block("Source", [block("EVD")]),
            block("Destination", [block("QUE")]),
            block("Complement", [block("Informed By")]),
          ]),
        ]),
      ]),
    ];
  });

  it("reads the legacy relations tree until the graph is migrated", () => {
    mocks.bulkReadSettings.mockReturnValue({ graphSettingsMigrated: false });

    expect(getDiscourseRelations()).toEqual([LEGACY_RELATION]);
    expect(mocks.getAllRelations).not.toHaveBeenCalled();
  });

  it("reads block props once the graph is migrated", () => {
    const settings = { graphSettingsMigrated: true };
    mocks.bulkReadSettings.mockReturnValue(settings);

    expect(getDiscourseRelations()).toEqual([PROPS_RELATION]);
    expect(mocks.bulkReadSettings).toHaveBeenCalledOnce();
    expect(mocks.getAllRelations).toHaveBeenCalledWith(settings);
  });

  it.each([
    [true, PROPS_RELATION],
    [false, LEGACY_RELATION],
  ])(
    "takes the migration state from a passed snapshot (%s)",
    (graphSettingsMigrated, expectedRelation) => {
      const snapshot = { graphSettingsMigrated } as SettingsSnapshot;

      expect(getDiscourseRelations(snapshot)).toEqual([expectedRelation]);
      expect(mocks.bulkReadSettings).not.toHaveBeenCalled();
    },
  );
});
