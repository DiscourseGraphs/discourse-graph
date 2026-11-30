import { describe, expect, it, vi } from "vitest";
import type { RoamBasicNode } from "roamjs-components/types";
import { getLeftSidebarPersonalSectionConfig } from "../getLeftSidebarSettings";

vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: vi.fn(),
}));

describe("personal favorite aliases in legacy settings", () => {
  it.each([
    { storedValue: undefined, expected: "" },
    { storedValue: "", expected: "" },
    { storedValue: "Daily actions", expected: "Daily actions" },
  ])("reads the alias value $storedValue", ({ storedValue, expected }) => {
    const alias: RoamBasicNode = {
      uid: "alias",
      text: "Alias",
      children:
        storedValue === undefined
          ? []
          : [{ uid: "alias-value", text: storedValue, children: [] }],
    };
    const tree: RoamBasicNode[] = [
      {
        uid: "personal",
        text: "user/Personal-Section",
        children: [
          {
            uid: "section",
            text: "Favorites",
            children: [
              {
                uid: "children",
                text: "Children",
                children: [
                  {
                    uid: "favorite",
                    text: "((favorite-source))",
                    children: [alias],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];

    const config = getLeftSidebarPersonalSectionConfig(tree, "user");

    expect(config.sections[0]?.children?.[0]?.alias).toMatchObject({
      uid: "alias",
      value: expected,
    });
  });
});
