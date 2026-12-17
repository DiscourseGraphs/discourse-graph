import { beforeEach, describe, expect, it, vi } from "vitest";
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

describe("a node type page with no legacy tree", () => {
  const nodePages = [["x-uid", "discourse-graph/nodes/X"]];

  beforeEach(() => {
    props.clear();
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => "user-a" },
        util: { generateUID: () => "generated-uid" },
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
  });

  it("is listed as a node type after the migration when it is empty", async () => {
    await migrateGraphLevel({
      "Feature Flags": "feature-flags-uid",
      Global: "global-uid",
    });

    expect(getAllDiscourseNodes()).toEqual([
      expect.objectContaining({ text: "X", type: "x-uid" }),
    ]);
  });

  it("keeps the conditions of an old-format specification through the migration", async () => {
    const clause = {
      type: "clause",
      source: "node",
      relation: "has title",
      target: "x",
    };
    props.set("x-uid", {
      format: "[[X]] - {content}",
      specification: [clause],
    });

    await migrateGraphLevel({
      "Feature Flags": "feature-flags-uid",
      Global: "global-uid",
    });

    expect(props.get("x-uid")).toEqual(
      expect.objectContaining({
        format: "[[X]] - {content}",
        specification: {
          enabled: true,
          query: {
            conditions: [clause],
            selections: [],
            custom: "",
            returnNode: "node",
          },
        },
      }),
    );
    expect(getAllDiscourseNodes()).toEqual([
      expect.objectContaining({ text: "X", type: "x-uid" }),
    ]);
  });
});
