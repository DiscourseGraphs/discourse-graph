import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InputTextNode, RoamBasicNode } from "roamjs-components/types";
import type { json } from "~/utils/getBlockProps";

const graph = vi.hoisted(() => {
  const pages = new Map<string, { title: string; tree: InputTextNode[] }>();
  const props = new Map<string, Record<string, json>>();
  (globalThis as { window: unknown }).window = {
    roamAlphaAPI: {
      util: { generateUID: () => "generated-uid" },
      data: {
        async: {
          fast: {
            q: () =>
              Promise.resolve(
                [...pages].map(([uid, { title }]) => [uid, title]),
              ),
          },
        },
        fast: {
          q: () =>
            [...props].map(([uid, pageProps]) => [
              uid,
              pages.get(uid)?.title,
              { ":block/props": pageProps },
            ]),
        },
      },
    },
  };
  return { pages, props };
});

vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/extensionSettings", () => ({ getSetting: vi.fn() }));
vi.mock("~/utils/parseQuery", () => ({ roamNodeToCondition: vi.fn() }));
vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: () => "",
}));
vi.mock("roamjs-components/writes", () => ({
  createPage: ({
    title,
    uid,
    tree,
  }: {
    title: string;
    uid: string;
    tree: InputTextNode[];
  }) => {
    graph.pages.set(uid, { title, tree });
    return Promise.resolve(uid);
  },
}));
vi.mock("~/utils/setBlockProps", () => ({
  default: vi.fn(),
  setBlockPropsAsync: (uid: string, pageProps: Record<string, json>) => {
    graph.props.set(uid, pageProps);
    return Promise.resolve(pageProps);
  },
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: (uid: string) => withUids(graph.pages.get(uid)?.tree ?? []),
}));

import INITIAL_NODE_VALUES from "~/data/defaultDiscourseNodes";
import initializeDiscourseNodes from "~/utils/initializeDiscourseNodes";
import internalError from "~/utils/internalError";
import { invalidateDiscourseNodeTypeCaches } from "~/utils/discourseNodeTypeCache";
import {
  getAllDiscourseNodes,
  readAllLegacyDiscourseNodeSettings,
} from "~/components/settings/utils/accessors";
import { DiscourseNodeSchema } from "~/components/settings/utils/zodSchema";

const withUids = (nodes: InputTextNode[]): RoamBasicNode[] =>
  nodes.map((node, index) => ({
    text: node.text,
    uid: `${node.text}-${index}`,
    children: withUids(node.children ?? []),
  }));

describe("default discourse node types", () => {
  beforeEach(() => {
    graph.pages.clear();
    graph.props.clear();
    invalidateDiscourseNodeTypeCaches();
  });

  it("are created and visible on a brand-new graph", async () => {
    const created = await initializeDiscourseNodes();

    expect(created).toBe(true);
    expect(getAllDiscourseNodes()).toEqual(
      INITIAL_NODE_VALUES.map(
        (node) =>
          expect.objectContaining({
            text: node.text,
            type: node.type,
            format: node.format,
            shortcut: node.shortcut,
            tag: node.tag,
            graphOverview: true,
            canvasSettings: expect.objectContaining({
              color: node.canvasSettings?.color,
            }) as unknown,
          }) as unknown,
      ),
    );
  });

  it("store the settings a later migration reads from their legacy tree", async () => {
    await initializeDiscourseNodes();

    expect(graph.pages.size).toBe(INITIAL_NODE_VALUES.length);
    for (const [uid, { title }] of graph.pages) {
      const legacy = readAllLegacyDiscourseNodeSettings(
        uid,
        title.replace("discourse-graph/nodes/", ""),
      );
      expect(graph.props.get(uid)).toEqual(DiscourseNodeSchema.parse(legacy));
    }
  });

  it("are not created when the only node type page is a renamed default", async () => {
    graph.pages.set("_CLM-node", {
      title: "discourse-graph/nodes/Assertion",
      tree: [],
    });

    const created = await initializeDiscourseNodes();

    expect(created).toBe(false);
    expect([...graph.pages.keys()]).toEqual(["_CLM-node"]);
  });

  it("are not created, and the load continues, when the node type page query fails", async () => {
    const error = new Error("query failed");
    vi.spyOn(window.roamAlphaAPI.data.async.fast, "q").mockRejectedValueOnce(
      error,
    );

    const created = await initializeDiscourseNodes();

    expect(created).toBe(false);
    expect(graph.pages.size).toBe(0);
    expect(internalError).toHaveBeenCalledWith({
      error,
      type: "DG Default Node Types",
      sendEmail: false,
    });
  });
});
