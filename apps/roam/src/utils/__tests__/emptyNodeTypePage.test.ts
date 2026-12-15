import { describe, expect, it, vi } from "vitest";
import type { json } from "~/utils/getBlockProps";

const props = vi.hoisted(() => new Map<string, Record<string, json>>());

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({
  getSetting: vi.fn(),
  setSetting: vi.fn(),
}));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: (title: string) =>
    title === "roam/js/discourse-graph" ? "settings-page" : "",
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: () => [],
}));
vi.mock("roamjs-components/writes", () => ({
  createBlock: () => Promise.resolve("marker-uid"),
}));
vi.mock("~/utils/getBlockProps", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: (uid: string) => props.get(uid) ?? {},
}));
vi.mock("~/utils/setBlockProps", () => ({
  default: vi.fn(),
  setBlockPropsAsync: (uid: string, pageProps: Record<string, json>) => {
    props.set(uid, pageProps);
    return Promise.resolve(pageProps);
  },
}));

import { migrateGraphLevel } from "~/components/settings/utils/migrateLegacyToBlockProps";
import { getAllDiscourseNodes } from "~/components/settings/utils/accessors";

describe("an empty node type page", () => {
  it("is listed as a node type after the migration", async () => {
    const nodePages = [["x-uid", "discourse-graph/nodes/X"]];
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => "user-a" },
        data: {
          async: { fast: { q: () => Promise.resolve(nodePages) } },
          fast: {
            q: () =>
              nodePages.map(([uid, title]) => [
                uid,
                title,
                { ":block/props": props.get(uid) },
              ]),
          },
        },
      },
    };

    await migrateGraphLevel({
      "Feature Flags": "feature-flags-uid",
      Global: "global-uid",
    });

    expect(getAllDiscourseNodes()).toEqual([
      expect.objectContaining({ text: "X", type: "x-uid" }),
    ]);
  });
});
