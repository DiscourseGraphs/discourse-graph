// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act, Simulate } from "react-dom/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RoamBasicNode } from "roamjs-components/types";
import { LeftSidebarPersonalSections } from "~/components/settings/LeftSidebarPersonalSettings";
import type { PersonalSettings } from "~/components/settings/utils/zodSchema";

const graph = vi.hoisted(() => ({
  tree: [] as RoamBasicNode[],
  nodes: new Map<string, RoamBasicNode>(),
  setPersonalSetting: vi.fn(),
}));

vi.mock("~/utils/discourseConfigRef", () => ({ default: graph }));
vi.mock("~/utils/refreshConfigTree", () => ({ default: vi.fn() }));
vi.mock("~/components/LeftSidebarView", () => ({ refreshAndNotify: vi.fn() }));
vi.mock("~/components/LeftSidebarCommands", () => ({
  commands: {},
  SidebarCommandPopover: () => null,
}));
vi.mock("~/components/settings/utils/accessors", () => ({
  setGlobalSetting: vi.fn(),
  setPersonalSetting: graph.setPersonalSetting,
}));
vi.mock("~/components/settings/utils/settingsCatalog", () => ({}));
vi.mock("roamjs-components/components/AutocompleteInput", () => ({
  default: () => null,
}));
vi.mock("roamjs-components/queries/getAllPageNames", () => ({
  default: () => [],
}));
vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: () => "config",
}));
vi.mock("roamjs-components/queries/getPageTitleByPageUid", () => ({
  default: () => "",
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: (uid: string) => graph.nodes.get(uid)?.children ?? [],
}));

const makeNode = (
  uid: string,
  text: string,
  children: RoamBasicNode[] = [],
): RoamBasicNode => {
  const node = { uid, text, children };
  graph.nodes.set(uid, node);
  return node;
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  graph.nodes.clear();
  graph.setPersonalSetting.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for a delayed first alias write before closing and reuses its block on the next edit", async () => {
  const source = makeNode("sourceblk", "{{Run :SmartBlock:Test}}");
  const favorite = makeNode("favorite1", `((${source.uid}))`);
  graph.tree = [
    makeNode("sidebar", "Left Sidebar", [
      makeNode("personal", "user/Personal-Section", [
        makeNode("section", "Favorites", [
          makeNode("settings", "Settings"),
          makeNode("children", "Children", [favorite]),
        ]),
      ]),
    ]),
  ];

  let uidSequence = 0;
  const createBlock = vi.fn(
    async ({
      block,
      location,
    }: {
      block: { uid: string; string: string };
      location: { "parent-uid": string };
    }) => {
      if (block.string === "Alias") {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      const node = makeNode(block.uid, block.string);
      graph.nodes.get(location["parent-uid"])?.children.push(node);
    },
  );
  vi.stubGlobal("roamAlphaAPI", {
    user: { uid: () => "user" },
    util: { generateUID: () => `test-${++uidSequence}` },
    data: {
      fast: {
        q: (query: string) => {
          const parentUid = query.match(/:block\/uid "([^"]+)"/)?.[1] ?? "";
          return (graph.nodes.get(parentUid)?.children ?? []).map((node) => [
            { ":block/uid": node.uid },
          ]);
        },
      },
    },
    pull: (_query: string, [, uid]: [string, string]) => ({
      ":block/string": graph.nodes.get(uid)?.text ?? "",
    }),
    createBlock,
    updateBlock: ({ block }: { block: { uid: string; string: string } }) => {
      const node = graph.nodes.get(block.uid);
      if (!node) return Promise.reject(new Error("Missing alias value block"));
      node.text = block.string;
      return Promise.resolve();
    },
  });

  const personalSettings = {
    "Left sidebar": [
      {
        name: "Favorites",
        Children: [{ uid: favorite.text, Alias: "" }],
        Settings: {
          Alias: "",
          Folded: false,
          "Truncate-result?": 75,
          "Result-limit": 10,
        },
      },
    ],
  } as PersonalSettings;
  act(() => {
    root.render(
      React.createElement(LeftSidebarPersonalSections, {
        personalSettings,
        expandedSectionUid: "section",
      }),
    );
  });

  const getDialog = () => document.querySelector(".bp3-dialog");
  const openAliasSettings = () =>
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[title="Child settings"]')!
        .click(),
    );
  const editAlias = (value: string) =>
    act(() => {
      const input = getDialog()!.querySelector<HTMLInputElement>("input")!;
      input.value = value;
      Simulate.change(input);
    });
  const closeAliasSettings = () =>
    act(() => {
      getDialog()!
        .querySelector<HTMLButtonElement>(".bp3-dialog-close-button")!
        .click();
    });
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  openAliasSettings();
  editAlias("First alias");
  closeAliasSettings();
  await advance(500);
  await advance(250);

  expect(createBlock).toHaveBeenCalled();
  expect(favorite.children).toHaveLength(0);
  expect(getDialog()).toBeTruthy();
  expect(graph.setPersonalSetting).not.toHaveBeenCalled();

  editAlias("Updated while saving");
  await advance(300);
  expect(createBlock).toHaveBeenCalledTimes(1);

  await advance(500);
  await advance(500);
  expect(getDialog()).toBeNull();
  expect(favorite.children).toHaveLength(1);
  const alias = favorite.children[0];
  expect(alias.children[0]?.text).toBe("Updated while saving");

  openAliasSettings();
  expect(getDialog()?.querySelector("input")?.value).toBe(
    "Updated while saving",
  );
  editAlias("Renamed alias");
  closeAliasSettings();
  await advance(250);
  await advance(500);

  expect(getDialog()).toBeNull();
  expect(favorite.children).toEqual([alias]);
  expect(alias.children.map((child) => child.text)).toEqual(["Renamed alias"]);
  expect(graph.setPersonalSetting).toHaveBeenLastCalledWith(
    ["Left sidebar"],
    [
      expect.objectContaining({
        Children: [{ uid: favorite.text, Alias: "Renamed alias" }],
      }),
    ],
  );
});
