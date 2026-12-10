// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isDeferredCanvasEmbedLocation } from "../isDeferredCanvasEmbedLocation";

const buttonIn = (html: string): Element => {
  document.body.innerHTML = html;
  const button = document.querySelector("button.dg-canvas");
  if (!button) throw new Error("fixture has no dg-canvas button");
  return button;
};

const BLOCK = `<div class="roam-block"><button class="dg-canvas"></button></div>`;

describe("isDeferredCanvasEmbedLocation", () => {
  it("defers in main-window linked references", () => {
    const button = buttonIn(
      `<div class="roam-article"><div class="rm-reference-main">${BLOCK}</div></div>`,
    );
    expect(isDeferredCanvasEmbedLocation(button)).toBe(true);
  });

  it("defers in sidebar linked references", () => {
    const button = buttonIn(
      `<div class="rm-sidebar-outline"><div class="rm-reference-main">${BLOCK}</div></div>`,
    );
    expect(isDeferredCanvasEmbedLocation(button)).toBe(true);
  });

  it("defers in Query Builder results", () => {
    const button = buttonIn(
      `<div class="roamjs-query-results-view"><div class="block-embed">${BLOCK}</div></div>`,
    );
    expect(isDeferredCanvasEmbedLocation(button)).toBe(true);
  });

  it("renders immediately on a page", () => {
    const button = buttonIn(
      `<div class="roam-article"><div class="rm-block-children">${BLOCK}</div></div>`,
    );
    expect(isDeferredCanvasEmbedLocation(button)).toBe(false);
  });

  it("renders immediately on a page opened in the sidebar", () => {
    const button = buttonIn(`<div class="rm-sidebar-outline">${BLOCK}</div>`);
    expect(isDeferredCanvasEmbedLocation(button)).toBe(false);
  });
});
