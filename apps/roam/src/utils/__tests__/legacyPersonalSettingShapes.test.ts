import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: vi.fn() }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));

import { getSetting } from "~/utils/extensionSettings";
import { readAllLegacyPersonalSettings } from "~/components/settings/utils/accessors";
import { PersonalSettingsSchema } from "~/components/settings/utils/zodSchema";
import {
  PERSONAL_KEYS,
  QUERY_KEYS,
} from "~/components/settings/utils/settingKeys";

const readLegacyQuerySettings = (stored: Record<string, unknown>) => {
  vi.mocked(getSetting).mockImplementation((key, defaultValue) =>
    key in stored ? stored[key] : defaultValue,
  );
  const result = PersonalSettingsSchema.safeParse(
    readAllLegacyPersonalSettings(),
  );
  expect(result.success).toBe(true);
  return result.data?.[PERSONAL_KEYS.query];
};

describe("legacy personal setting shapes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: { user: { uid: () => "user-a" }, pull: () => null },
    };
  });

  it.each([
    ["a string", "custom/*", ["custom/*"]],
    [
      "an object",
      { "custom/*": "", "discourse-graph/queries/*": "" },
      ["custom/*", "discourse-graph/queries/*"],
    ],
  ])(
    "converts query pages stored as %s into a list",
    (_shape, stored, expected) => {
      expect(
        readLegacyQuerySettings({ "query-pages": stored })?.[
          QUERY_KEYS.queryPages
        ],
      ).toEqual(expected);
    },
  );

  it("converts a default page size stored as text into a number", () => {
    expect(
      readLegacyQuerySettings({ "default-page-size": "25" })?.[
        QUERY_KEYS.defaultPageSize
      ],
    ).toBe(25);
  });
});
