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

  it("reads relations from block props even when the legacy tree has relations", () => {
    const settings = {} as SettingsSnapshot;
    mocks.bulkReadSettings.mockReturnValue(settings);

    expect(getDiscourseRelations()).toEqual([PROPS_RELATION]);
    expect(mocks.bulkReadSettings).toHaveBeenCalledOnce();
    expect(mocks.getAllRelations).toHaveBeenCalledWith(settings);
  });

  it("uses a passed snapshot instead of reading settings again", () => {
    const snapshot = {} as SettingsSnapshot;

    expect(getDiscourseRelations(snapshot)).toEqual([PROPS_RELATION]);
    expect(mocks.bulkReadSettings).not.toHaveBeenCalled();
    expect(mocks.getAllRelations).toHaveBeenCalledWith(snapshot);
  });
});
