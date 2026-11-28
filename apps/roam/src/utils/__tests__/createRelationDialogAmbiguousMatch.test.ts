// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import renderOverlay from "roamjs-components/util/renderOverlay";
import { render as renderToast } from "roamjs-components/components/Toast";
import { renderCreateRelationDialog } from "~/components/CreateRelationDialog";
import { createReifiedRelation } from "~/utils/createReifiedBlock";
import type { DiscourseRelation } from "~/utils/getDiscourseRelations";
import internalError from "~/utils/internalError";

const SOURCE_CLAIM = { title: "[[CLM]] - source claim", uid: "clm-1" };
const SUPPORTS = {
  source: "_EVD-node",
  destination: "_CLM-node",
  label: "Supports",
  complement: "Supported By",
  triples: [],
};

const mocks = vi.hoisted(() => ({
  relations: [] as DiscourseRelation[],
  pages: [] as [string, string][],
  unidentifiedTitle: "[[EVD]] - unidentified page",
}));
vi.mock("~/utils/getDiscourseNodes", () => ({
  default: () => [
    { type: "_CLM-node", text: "Claim", format: "[[CLM]] - {content}" },
    { type: "_EVD-node", text: "Evidence", format: "[[EVD]] - {content}" },
    { type: "_SRC-node", text: "Source", format: "{content}" },
  ],
}));
vi.mock("~/utils/findDiscourseNode", () => ({
  default: ({ title }: { title: string }) => {
    if (title === mocks.unidentifiedTitle) return false;
    if (title.startsWith("[[CLM]]")) return { type: "_CLM-node" };
    if (title.startsWith("[[EVD]]")) return { type: "_EVD-node" };
    return false;
  },
}));
vi.mock("~/utils/getDiscourseRelations", () => ({
  default: () => mocks.relations,
}));
vi.mock("~/utils/relationSchemaAcceptance", () => ({
  excludeProvisionalRelationSchemas: <T>(relations: T[]): T[] => relations,
}));
vi.mock("~/utils/createReifiedBlock", () => ({
  createReifiedRelation: vi.fn().mockResolvedValue("new-relation"),
}));
vi.mock("~/utils/storedRelations", () => ({
  getStoredRelationsEnabled: () => true,
}));
vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/discourseContextMutationRefresh", () => ({
  refreshDiscourseContextsForMutatedUids: vi.fn(),
}));
vi.mock("roamjs-components/queries/getPageTitleByPageUid", () => ({
  default: () => SOURCE_CLAIM.title,
}));
vi.mock("roamjs-components/components/MenuItemSelect", async () => {
  const { createElement, Fragment } = await import("react");
  return {
    default: ({
      items,
      onItemSelect,
    }: {
      items: string[];
      onItemSelect: (item: string) => void;
    }) =>
      createElement(
        Fragment,
        null,
        items.map((item) =>
          createElement(
            "button",
            { key: item, onClick: () => onItemSelect(item) },
            item,
          ),
        ),
      ),
  };
});
vi.mock("roamjs-components/util/renderOverlay", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/components/Toast", () => ({ render: vi.fn() }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  mocks.pages = [
    [SOURCE_CLAIM.title, SOURCE_CLAIM.uid],
    ["[[CLM]] - other claim", "clm-2"],
    ["[[EVD]] - evidence one", "evd-1"],
    ["[[EVD]] - evidence two", "evd-2"],
  ];
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    roamAlphaAPI: { data: { fast: { q: () => mocks.pages } } },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

const openDialog = (): void => {
  renderCreateRelationDialog({ sourceNodeUid: SOURCE_CLAIM.uid });
  const overlay = vi.mocked(renderOverlay).mock.calls[0]?.[0];
  if (!overlay?.Overlay) throw new Error("The dialog did not open");
  const { Overlay, props } = overlay;
  act(() => {
    root.render(
      React.createElement(Overlay, {
        ...props,
        onClose: vi.fn(),
        isOpen: true,
      }),
    );
  });
};

// The real AutocompleteInput sends the highlighted suggestion to the dialog on
// every keystroke.
const typeTarget = (query: string): void => {
  const input = document.querySelector<HTMLInputElement>(
    "input[placeholder='Search for a page...']",
  );
  if (!input) throw new Error("The target input did not render");
  const valueProperty = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  for (let length = 1; length <= query.length; length += 1) {
    act(() => {
      valueProperty?.set?.call(input, query.slice(0, length));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
};

const clickButton = (text: string): HTMLButtonElement => {
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === text,
  );
  if (!button) throw new Error(`No "${text}" button`);
  return button;
};

const pickHighlightedSuggestion = (): void => {
  const suggestion = document.querySelector<HTMLElement>(
    ".roamjs-autocomplete-input a",
  );
  if (!suggestion) throw new Error("No suggestion is showing");
  act(() => suggestion.click());
};

const clickCreate = async (): Promise<string> => {
  const button = clickButton("Create");
  expect(button.disabled).toBe(false);
  await act(() => {
    button.click();
    return Promise.resolve();
  });
  await vi.waitFor(() => expect(renderToast).toHaveBeenCalled());
  const toast = document.createElement("div");
  const toastRoot = createRoot(toast);
  act(() => {
    toastRoot.render(
      vi.mocked(renderToast).mock.calls[0][0].content as React.ReactElement,
    );
  });
  const text = toast.textContent ?? "";
  act(() => toastRoot.unmount());
  return text;
};

it("reports two same-named relation definitions once, on Create, and tells the user", async () => {
  mocks.relations = [
    { ...SUPPORTS, id: "first-definition" },
    { ...SUPPORTS, id: "second-definition" },
  ];
  openDialog();

  typeTarget("evidence one");
  expect(internalError).not.toHaveBeenCalled();

  const toastText = await clickCreate();
  expect(internalError).toHaveBeenCalledTimes(1);
  expect(internalError).toHaveBeenCalledWith({
    type: "Create Relation dialog",
    error:
      "Too many relations between _EVD-node and _CLM-node: -first-definition,-second-definition",
    sendEmail: false,
  });
  expect(createReifiedRelation).toHaveBeenCalledWith({
    relationBlockUid: "first-definition",
    sourceUid: "evd-1",
    destinationUid: SOURCE_CLAIM.uid,
  });
  expect(toastText).toContain(
    'More than one relation type named "Supported By"',
  );
});

it("does not report one symmetric relation that matches in both directions", async () => {
  mocks.relations = [
    {
      id: "related",
      source: "_CLM-node",
      destination: "_CLM-node",
      label: "Related To",
      complement: "Related To",
      triples: [],
    },
  ];
  openDialog();

  typeTarget("other claim");
  const toastText = await clickCreate();

  expect(internalError).not.toHaveBeenCalled();
  expect(createReifiedRelation).toHaveBeenCalledWith({
    relationBlockUid: "related",
    sourceUid: SOURCE_CLAIM.uid,
    destinationUid: "clm-2",
  });
  expect(toastText).toBe("Created relation");
});

it("reports a target whose node type cannot be identified once per dialog", () => {
  mocks.relations = [{ ...SUPPORTS, id: "only-definition" }];
  mocks.pages = [...mocks.pages, [mocks.unidentifiedTitle, "evd-3"]];
  openDialog();

  typeTarget("unidentified");

  expect(internalError).toHaveBeenCalledTimes(1);
  expect(internalError).toHaveBeenCalledWith({
    type: "Create Relation dialog",
    error: "Could not identify node downstream",
  });
});

it("reports on Create a picked target that has no relation under a newly chosen relation name", async () => {
  mocks.relations = [
    { ...SUPPORTS, id: "supports" },
    {
      id: "cites",
      source: "_SRC-node",
      destination: "_CLM-node",
      label: "Cited By",
      complement: "Cites",
      triples: [],
    },
  ];
  openDialog();

  typeTarget("evidence one");
  pickHighlightedSuggestion();
  act(() => clickButton("Cites").click());
  const toastText = await clickCreate();

  expect(internalError).toHaveBeenCalledTimes(1);
  expect(internalError).toHaveBeenCalledWith({
    type: "Create Relation dialog",
    error: "Could not find the relation",
  });
  expect(createReifiedRelation).not.toHaveBeenCalled();
  expect(toastText).toBe("Failed to create relation");
});
