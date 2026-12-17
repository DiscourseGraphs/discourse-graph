import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InputTextNode, RoamBasicNode } from "roamjs-components/types";
import type { json } from "~/utils/getBlockProps";

const graph = vi.hoisted(() => {
  const pages = new Map<string, { title: string; tree: InputTextNode[] }>();
  const props = new Map<string, Record<string, json>>();
  const failingWrites = new Set<string>();
  (globalThis as { window: unknown }).window = {
    roamAlphaAPI: {
      util: { generateUID: () => "generated-uid" },
      pull: (_: string, [, uid]: [string, string]) => ({
        ":block/props": props.get(uid),
      }),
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
  return { pages, props, failingWrites };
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
    if (graph.failingWrites.has(uid)) {
      return Promise.reject(new Error("write failed"));
    }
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
import { GRAPH_MIGRATION_MARKER } from "~/components/settings/utils/migrationMarkers";

const MIGRATED = { [GRAPH_MIGRATION_MARKER]: "marker-uid" };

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
    graph.failingWrites.clear();
    vi.mocked(internalError).mockClear();
    invalidateDiscourseNodeTypeCaches();
  });

  it("are created and visible on a brand-new graph", async () => {
    const created = await initializeDiscourseNodes({});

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
    await initializeDiscourseNodes({});

    expect(graph.pages.size).toBe(INITIAL_NODE_VALUES.length);
    for (const [uid, { title }] of graph.pages) {
      const legacy = readAllLegacyDiscourseNodeSettings(
        uid,
        title.replace("discourse-graph/nodes/", ""),
      );
      expect(graph.props.get(uid)).toEqual(DiscourseNodeSchema.parse(legacy));
    }
  });

  it("get their settings on the next load when the first settings write failed", async () => {
    graph.failingWrites.add("_CLM-node");

    const created = await initializeDiscourseNodes({});

    expect(created).toBe(true);
    expect(graph.pages.has("_CLM-node")).toBe(true);
    expect(getAllDiscourseNodes().map((node) => node.type)).not.toContain(
      "_CLM-node",
    );
    expect(internalError).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "DG Default Node Types",
        context: { nodeType: "Claim" },
      }),
    );

    graph.failingWrites.clear();
    const repaired = await initializeDiscourseNodes(MIGRATED);

    expect(repaired).toBe(true);
    expect(
      getAllDiscourseNodes()
        .map((node) => node.type)
        .sort(),
    ).toEqual(INITIAL_NODE_VALUES.map((node) => node.type).sort());
    expect(graph.props.get("_CLM-node")).toEqual(
      DiscourseNodeSchema.parse(INITIAL_NODE_VALUES[0]),
    );
  });

  it("are written from the defaults for a default page with no settings, only on a migrated graph", async () => {
    graph.pages.set("_CLM-node", {
      title: "discourse-graph/nodes/Claim",
      tree: [{ text: "Format", children: [{ text: "[[CLAIM]] - {content}" }] }],
    });

    expect(await initializeDiscourseNodes({})).toBe(false);
    expect(graph.props.has("_CLM-node")).toBe(false);

    expect(await initializeDiscourseNodes(MIGRATED)).toBe(true);
    expect(graph.pages.size).toBe(1);
    expect(graph.props.get("_CLM-node")).toEqual(
      DiscourseNodeSchema.parse(INITIAL_NODE_VALUES[0]),
    );
  });

  it("are left alone on later loads: a deleted default stays deleted and an edited one keeps its settings", async () => {
    await initializeDiscourseNodes({});
    graph.pages.delete("_CLM-node");
    graph.props.delete("_CLM-node");
    const edited = { ...graph.props.get("_QUE-node"), shortcut: "Z" };
    graph.props.set("_QUE-node", edited);

    const created = await initializeDiscourseNodes(MIGRATED);

    expect(created).toBe(false);
    expect(graph.pages.has("_CLM-node")).toBe(false);
    expect(graph.props.get("_QUE-node")).toEqual(edited);
  });

  it("are not created, and a renamed default gets no settings, when the only node type page is a renamed default", async () => {
    graph.pages.set("_CLM-node", {
      title: "discourse-graph/nodes/Assertion",
      tree: [],
    });

    const created = await initializeDiscourseNodes(MIGRATED);

    expect(created).toBe(false);
    expect([...graph.pages.keys()]).toEqual(["_CLM-node"]);
    expect(graph.props.has("_CLM-node")).toBe(false);
  });

  it("are not created, and the load continues, when the node type page query fails", async () => {
    const error = new Error("query failed");
    vi.spyOn(window.roamAlphaAPI.data.async.fast, "q").mockRejectedValueOnce(
      error,
    );

    const created = await initializeDiscourseNodes({});

    expect(created).toBe(false);
    expect(graph.pages.size).toBe(0);
    expect(internalError).toHaveBeenCalledWith({
      error,
      type: "DG Default Node Types",
      sendEmail: false,
    });
  });
});
