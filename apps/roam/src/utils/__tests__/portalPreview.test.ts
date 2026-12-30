import { describe, expect, it, vi } from "vitest";
import { Box, Editor, TLPageId, TLShape, TLShapeId } from "tldraw";
import {
  fitBounds,
  getPreviewBoxes,
  wrapLabel,
} from "~/components/canvas/portalPreview";

// These modules call the Roam API when they are imported.
vi.mock("~/utils/getDiscourseNodes", () => ({ default: () => [] }));
vi.mock("~/utils/roamReactComponents", () => ({}));

vi.mock("~/components/canvas/Tldraw", () => ({
  discourseContext: {
    nodes: {
      evd: {
        type: "evd",
        text: "Evidence",
        format: "[[EVD]] - {content} - {Source}",
        canvasSettings: { color: "ff0000", "key-image": "true" },
      },
      que: {
        type: "que",
        text: "Question",
        format: "[[QUE]] - {content}",
        canvasSettings: { color: "00ff00" },
      },
    },
    relations: {},
  },
}));

const PAGE_ID = "page:target" as TLPageId;

type ShapeInput = {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  bounds?: Box;
  maskedBounds?: Box;
  isMasked?: boolean;
  parentId?: string;
};

const createEditorStub = (inputs: ShapeInput[]): Editor => {
  const inputsById = new Map(inputs.map((input) => [input.id, input]));
  return {
    getSortedChildIdsForParent: (parentId: string) =>
      inputs
        .filter((s) => (s.parentId ?? PAGE_ID) === parentId)
        .map((s) => s.id),
    getShape: (id: TLShapeId) => {
      const { type, props = {}, meta = {} } = inputsById.get(id)!;
      return { id, type, props, meta } as unknown as TLShape;
    },
    getShapePageBounds: (id: TLShapeId) =>
      inputsById.get(id)?.bounds ?? new Box(0, 0, 100, 50),
    getShapeMaskedPageBounds: (id: TLShapeId) => {
      const { bounds, maskedBounds, isMasked } = inputsById.get(id)!;
      if (isMasked) return undefined;
      return maskedBounds ?? bounds ?? new Box(0, 0, 100, 50);
    },
    getAsset: () => ({ props: { src: "https://example.com/asset.png" } }),
    getPage: (id: string) =>
      id === "page:inner" ? { name: "Inner" } : undefined,
  } as unknown as Editor;
};

const getBoxes = (inputs: ShapeInput[]) =>
  getPreviewBoxes({
    editor: createEditorStub(inputs),
    pageId: PAGE_ID,
    container: new Box(0, 0, 400, 300),
  });

describe("getPreviewBoxes", () => {
  it("labels discourse nodes without their format, and keeps the key image", () => {
    const [box] = getBoxes([
      {
        id: "shape:a",
        type: "discourse-node",
        props: {
          nodeTypeId: "evd",
          title: "[[EVD]] - Actin assembled - [[@a2020]]",
          imageUrl: "https://example.com/key.png",
        },
      },
    ]);
    expect(box.label).toBe("Actin assembled");
    expect(box.imageUrl).toBe("https://example.com/key.png");
  });

  it("leaves out a key image that the node type's settings hide", () => {
    const [box] = getBoxes([
      {
        id: "shape:a",
        type: "discourse-node",
        props: { nodeTypeId: "que", title: "", imageUrl: "https://a.co/b.png" },
      },
    ]);
    expect(box.imageUrl).toBeUndefined();
  });

  it("labels portals with the current name of their target page", () => {
    const portal = (targetPageId: string): ShapeInput => ({
      id: "shape:a",
      type: "geo",
      props: { text: "⤵ Old name", color: "violet" },
      meta: { dgSubpage: { targetPageId } },
    });
    expect(getBoxes([portal("page:inner")])[0].label).toBe("Inner");
    expect(getBoxes([portal("page:gone")])[0].label).toBe(
      "Target page not found",
    );
  });

  it("labels frames and text, and keeps an image's crop", () => {
    const crop = { topLeft: { x: 0, y: 0 }, bottomRight: { x: 0.5, y: 1 } };
    const boxes = getBoxes([
      { id: "shape:a", type: "frame", props: { name: "Study A" } },
      { id: "shape:b", type: "text", props: { text: "caption" } },
      { id: "shape:c", type: "image", props: { assetId: "asset:1", crop } },
    ]);
    expect(boxes.map((b) => b.label)).toEqual(["Study A", "caption", ""]);
    expect(boxes[2].imageUrl).toBe("https://example.com/asset.png");
    expect(boxes[2].crop).toBe(crop);
  });

  it("skips arrows, relations, groups, and shapes that can't be seen, but keeps grouped children", () => {
    const boxes = getBoxes([
      { id: "shape:arrow", type: "arrow", props: { bend: 0 } },
      { id: "shape:relation", type: "some-relation-id", props: { bend: 0 } },
      { id: "shape:empty", type: "geo", bounds: new Box(0, 0, 0, 50) },
      { id: "shape:hidden", type: "geo", isMasked: true },
      { id: "shape:group", type: "group" },
      { id: "shape:child", type: "geo", parentId: "shape:group" },
    ]);
    expect(boxes.map((b) => b.id)).toEqual(["shape:child"]);
  });

  it("fits to the visible part of a shape, and keeps its full size", () => {
    const [box] = getBoxes([
      {
        id: "shape:a",
        type: "image",
        props: { assetId: "asset:1" },
        bounds: new Box(0, 0, 800, 300),
        maskedBounds: new Box(0, 0, 400, 300),
      },
    ]);
    expect(box.bounds.w).toBe(400);
    expect(box.fullBounds.w).toBe(800);
  });

  it("returns no boxes for an empty page", () => {
    expect(getBoxes([])).toEqual([]);
  });

  it("scales boxes to fit the container", () => {
    const boxes = getBoxes([
      { id: "shape:a", type: "geo", bounds: new Box(1000, 0, 400, 300) },
      { id: "shape:b", type: "geo", bounds: new Box(1400, 300, 400, 300) },
    ]);
    expect(boxes.map(({ bounds: { x, y, w, h } }) => [x, y, w, h])).toEqual([
      [0, 0, 200, 150],
      [200, 150, 200, 150],
    ]);
  });
});

describe("fitBounds", () => {
  it("centers content on the axis with spare room", () => {
    expect(
      fitBounds({
        content: new Box(0, 0, 100, 100),
        container: new Box(8, 48, 400, 200),
      }),
    ).toEqual({ scale: 2, x: 108, y: 48 });
  });

  it("scales to zero, not below, when the container has no room", () => {
    const { scale } = fitBounds({
      content: new Box(0, 0, 100, 100),
      container: new Box(8, 48, 0, 0),
    });
    expect(scale).toBe(0);
  });
});

describe("wrapLabel", () => {
  it("wraps on words", () => {
    expect(
      wrapLabel({ text: "How fast does actin grow", maxChars: 9, maxLines: 5 }),
    ).toEqual(["How fast", "does", "actin", "grow"]);
  });

  it("marks cut-off text with an ellipsis", () => {
    expect(
      wrapLabel({ text: "How fast does actin grow", maxChars: 9, maxLines: 2 }),
    ).toEqual(["How fast", "does…"]);
    expect(
      wrapLabel({ text: "Polymerization", maxChars: 8, maxLines: 2 }),
    ).toEqual(["Polymer…"]);
  });

  it("returns nothing when a label could not be read", () => {
    expect(wrapLabel({ text: "actin", maxChars: 3, maxLines: 5 })).toEqual([]);
    expect(wrapLabel({ text: "actin", maxChars: 20, maxLines: 0 })).toEqual([]);
    expect(wrapLabel({ text: "", maxChars: 20, maxLines: 5 })).toEqual([]);
  });
});
