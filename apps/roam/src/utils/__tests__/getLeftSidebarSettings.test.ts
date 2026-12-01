import { describe, expect, it, vi } from "vitest";
import {
  mergePersonalSectionsWithAccessor,
  type LeftSidebarPersonalSectionConfig,
} from "~/utils/getLeftSidebarSettings";
import { PersonalSectionSchema } from "~/components/settings/utils/zodSchema";

vi.mock("~/utils/getExportSettings", () => ({}));

describe("mergePersonalSectionsWithAccessor", () => {
  it("reserves explicitly identified sections before pairing older same-name entries", () => {
    const legacy = ["first", "second"].map((uid) => ({
      uid,
      text: "Projects",
    }));
    const saved = [
      PersonalSectionSchema.parse({ uid: "first", name: "Projects" }),
      PersonalSectionSchema.parse({ name: "Projects" }),
    ].reverse();

    expect(
      mergePersonalSectionsWithAccessor(legacy, saved).map(
        (section) => section.uid,
      ),
    ).toEqual(["second", "first"]);
  });

  it("gives repeated favorites their own legacy row and alias block IDs", () => {
    const target = "((favorite1))";
    const legacySection: LeftSidebarPersonalSectionConfig = {
      uid: "section",
      text: "Favorites",
      children: [
        {
          uid: "first",
          text: target,
          children: [],
          alias: { uid: "alias1", value: "First" },
        },
        {
          uid: "second",
          text: target,
          children: [],
          alias: { uid: "alias2", value: "Second" },
        },
      ],
    };
    const savedSection = PersonalSectionSchema.parse({
      name: legacySection.text,
      Children: [
        { uid: target, Alias: "First" },
        { uid: target, Alias: "Second" },
      ],
    });

    expect(
      mergePersonalSectionsWithAccessor([legacySection], [savedSection])[0]
        ?.children,
    ).toEqual(legacySection.children);
  });
});
