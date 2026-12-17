// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingItemRow from "~/components/settings/components/SettingItemRow";
import DiscourseContextOverlayExample from "~/components/settings/components/DiscourseContextOverlayExample";

vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn(() => []) }));
vi.mock("~/utils/getDiscourseRelations", () => ({ default: vi.fn(() => []) }));
vi.mock("roamjs-components/util/extensionApiContext", () => ({
  default: vi.fn(() => ({ settings: { get: vi.fn(), set: vi.fn() } })),
}));
vi.mock("~/utils/storedRelations", () => ({
  getStoredRelationsEnabled: vi.fn(() => true),
  getInstallDefault: vi.fn(() => true),
}));

const { graphCalls } = vi.hoisted(() => {
  const graphCalls: string[] = [];
  const recordingApi = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, key) => recordingApi(`${path}.${String(key)}`),
      apply: () => {
        graphCalls.push(path);
        return path.endsWith(".q") ? [] : undefined;
      },
    });
  Object.assign(globalThis, { roamAlphaAPI: recordingApi("roamAlphaAPI") });
  return { graphCalls };
});

describe("setting examples", () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = (element: React.ReactElement): void => {
    act(() => root.render(element));
  };
  const button = (text: string): HTMLElement | undefined =>
    [
      ...document.querySelectorAll<HTMLElement>("a[role='button'], button"),
    ].find((el) => el.textContent?.trim() === text);

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    graphCalls.length = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("toggles a row's example open and closed", () => {
    render(
      React.createElement(SettingItemRow, {
        label: "Overlay",
        description: "Shows a badge.",
        control: React.createElement("input"),
        example: React.createElement("div", { id: "the-example" }, "Example"),
      }),
    );
    const toggle = button("Show example")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(button("Hide example")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("the-example")).not.toBeNull();
  });

  it("renders no example toggle for a row without one", () => {
    render(
      React.createElement(SettingItemRow, {
        label: "Plain",
        description: "No example here.",
        control: React.createElement("input"),
      }),
    );
    expect(button("Show example")).toBeUndefined();
  });

  it("opens the real discourse context popover on mock results, read-only", () => {
    const dialogKeyDown = vi.fn();
    render(
      React.createElement(
        "div",
        { onKeyDown: dialogKeyDown },
        React.createElement(DiscourseContextOverlayExample),
      ),
    );
    const badge = document.querySelector<HTMLElement>(
      ".roamjs-discourse-context-overlay",
    )!;
    expect(badge.textContent).toBe("35");
    act(() => badge.click());

    const tabs = [...document.querySelectorAll("[role='tab']")].map(
      (t) => t.textContent,
    );
    expect(tabs).toEqual(["(2) Supported By", "(1) Informs"]);
    expect(document.body.textContent).toContain(
      "Sleep-deprived mice forget maze routes",
    );
    expect(button("Add relation")).toBeUndefined();
    expect(
      document.querySelector(".roamjs-query-results-delete-relation"),
    ).toBeNull();

    const link = document.querySelector<HTMLAnchorElement>(
      ".roamjs-discourse-context-popover a.rm-page-ref",
    )!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(true);

    act(() => {
      link.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dialogKeyDown).not.toHaveBeenCalled();
    expect(document.querySelector(".bp3-popover-open")).toBeNull();

    act(() => {
      badge.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dialogKeyDown).toHaveBeenCalledTimes(1);

    const writes = graphCalls.filter((c) =>
      /create|update|delete|move|upsert/i.test(c),
    );
    expect(writes).toEqual([]);
  });
});
