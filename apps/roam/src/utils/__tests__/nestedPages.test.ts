// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTLStore,
  defaultBindingUtils,
  defaultShapeUtils,
  defaultTools,
  defaultShapeTools,
  Editor,
  loadSnapshot,
  TldrawOptions,
  TLGeoShape,
  TLPageId,
  TLShapeId,
} from "tldraw";
import { isConvertibleShape } from "~/components/canvas/convertShapeToDiscourseNode";
import {
  createPortal,
  enterPage,
  getPageLineage,
  getPortalTargetId,
  getPortalTitle,
} from "~/components/canvas/nestedPages";
import { defaultShapeUtilsWithPortals } from "~/components/canvas/PortalGeoShapeUtil";

vi.mock("~/components/canvas/DiscourseNodeUtil", () => ({
  COLOR_PALETTE: { violet: "#ae3ec9" },
  DEFAULT_STYLE_PROPS: {},
}));
vi.mock("~/utils/calcCanvasNodeSizeAndImg", () => ({ default: vi.fn() }));
vi.mock("~/components/canvas/portalPreview", () => ({}));

// jsdom has no matchMedia, which Editor reads for the color scheme.
vi.stubGlobal(
  "matchMedia",
  vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
);

const createEditor = (options: Partial<TldrawOptions> = {}): Editor => {
  const container = document.createElement("div");
  container.tabIndex = 0;
  document.body.appendChild(container);
  return new Editor({
    store: createTLStore({ shapeUtils: defaultShapeUtils }),
    shapeUtils: defaultShapeUtilsWithPortals,
    bindingUtils: defaultBindingUtils,
    tools: [...defaultTools, ...defaultShapeTools],
    getContainer: () => container,
    initialState: "select",
    options,
  });
};

const getOnlyPortal = (editor: Editor): TLGeoShape => {
  const shapes = editor.getCurrentPageShapes();
  expect(shapes).toHaveLength(1);
  return shapes[0] as TLGeoShape;
};

const clickCenter = ({
  editor,
  shapeId,
  clicks = 1,
}: {
  editor: Editor;
  shapeId: TLShapeId;
  clicks?: number;
}): void => {
  const point = editor.pageToScreen(editor.getShapePageBounds(shapeId)!.center);
  const event = {
    type: "pointer",
    target: "canvas",
    point,
    pointerId: 1,
    button: 0,
    isPen: false,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
  } as const;
  for (let i = 0; i < clicks; i++) {
    editor.dispatch({ ...event, name: "pointer_down" });
    editor.dispatch({ ...event, name: "pointer_up" });
    // Editor queues events until its next tick.
    editor.emit("tick", 16);
  }
};

describe("portals", () => {
  let editor: Editor;
  let rootId: TLPageId;
  let portal: TLGeoShape;
  let targetId: TLPageId;

  beforeEach(() => {
    editor = createEditor();
    rootId = editor.getCurrentPageId();
    expect(createPortal(editor)).toBe(true);
    portal = getOnlyPortal(editor);
    targetId = getPortalTargetId(portal)!;
  });

  it("nest the target page under the page they were created on", () => {
    expect(getPageLineage(editor, targetId).map((page) => page.id)).toEqual([
      rootId,
      targetId,
    ]);
  });

  it("are undone together with their target page, and nothing else", () => {
    const editor = createEditor();
    editor.createShape({ type: "geo" });
    createPortal(editor);
    editor.undo();
    expect(editor.getPages()).toHaveLength(1);
    expect(editor.getCurrentPageShapes()).toHaveLength(1);
  });

  it("are not placed inside a frame that they cover", () => {
    const editor = createEditor();
    const { x, y, w, h } = editor.getViewportPageBounds();
    editor.createShape({ type: "frame", x, y, props: { w, h } });
    createPortal(editor);
    expect(editor.getOnlySelectedShape()?.parentId).toBe(
      editor.getCurrentPageId(),
    );
  });

  it("follow the target page's name, and say when it is gone", () => {
    editor.renamePage(targetId, "Renamed");
    expect(getPortalTitle(editor, portal)).toBe("Renamed");
    editor.deletePage(targetId);
    expect(getPortalTitle(editor, portal)).toBe("Target page not found");
  });

  it("are not edited or replaced by a click on the center while selected", () => {
    editor.select(portal.id);
    clickCenter({ editor, shapeId: portal.id });
    expect(editor.isIn("select.idle")).toBe(true);
    expect(editor.getEditingShapeId()).toBeNull();
  });

  it("are not edited when Enter is pressed", () => {
    editor.select(portal.id);
    const event = {
      type: "keyboard",
      key: "Enter",
      code: "Enter",
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
    } as const;
    editor.dispatch({ ...event, name: "key_down" });
    editor.dispatch({ ...event, name: "key_up" });
    editor.emit("tick", 16);
    expect(editor.getEditingShapeId()).toBeNull();
  });

  it("open their target page on a double-click, without adding a shape", () => {
    clickCenter({ editor, shapeId: portal.id, clicks: 2 });
    expect(editor.getCurrentPageId()).toBe(targetId);
    expect(editor.getPageShapeIds(rootId).size).toBe(1);
    expect(editor.getPageShapeIds(targetId).size).toBe(0);
  });

  it("can't be converted to a discourse node", () => {
    expect(isConvertibleShape(portal)).toBe(false);
    expect(isConvertibleShape({ ...portal, meta: {} })).toBe(true);
  });

  it.each(["maxPages", "maxShapesPerPage"] as const)(
    "are not created at the %s limit",
    (limit) => {
      const atLimit = createEditor({ [limit]: 1 });
      atLimit.createShape({ type: "geo" });
      expect(createPortal(atLimit)).toBe(false);
      expect(atLimit.getPages()).toHaveLength(1);
      expect(atLimit.getCurrentPageShapes()).toHaveLength(1);
    },
  );

  it("load as labeled geo shapes in plugin versions without them", () => {
    const oldVersion = createTLStore({ shapeUtils: defaultShapeUtils });
    loadSnapshot(oldVersion, editor.store.getStoreSnapshot());

    const loaded = oldVersion.get(portal.id) as TLGeoShape;
    expect(loaded.type).toBe("geo");
    expect(loaded.props.text).toBe(`⤵ ${editor.getPage(targetId)!.name}`);
    expect(getPortalTargetId(loaded)).toBe(targetId);
    expect(oldVersion.get(targetId)?.meta).toEqual(
      editor.getPage(targetId)!.meta,
    );
  });

  it("would stop those versions loading the canvas if they had their own type", () => {
    const snapshot = editor.store.getStoreSnapshot();
    const withCustomType = {
      ...snapshot,
      store: { ...snapshot.store, [portal.id]: { ...portal, type: "portal" } },
    } as unknown as typeof snapshot;
    expect(() =>
      loadSnapshot(
        createTLStore({ shapeUtils: defaultShapeUtils }),
        withCustomType,
      ),
    ).toThrow();
  });
});

describe("enterPage", () => {
  it("fits a first visit without zooming in, then keeps each page's camera", () => {
    const editor = createEditor();
    const rootId = editor.getCurrentPageId();
    createPortal(editor);
    const targetId = getPortalTargetId(getOnlyPortal(editor))!;
    editor.setCamera({ x: 5, y: 6, z: 0.5 }, { immediate: true });
    editor.setCurrentPage(targetId);
    editor.createShape({ type: "geo", x: 5000, y: 0, props: { w: 10, h: 10 } });
    editor.setCurrentPage(rootId);

    enterPage(editor, targetId);
    expect(editor.getZoomLevel()).toBe(1);
    expect(editor.getCamera().x).not.toBe(0);
    enterPage(editor, rootId);
    expect(editor.getCamera()).toMatchObject({ x: 5, y: 6, z: 0.5 });
  });

  it("goes back to a page that was never panned without moving it", () => {
    const editor = createEditor();
    const rootId = editor.getCurrentPageId();
    editor.createShape({ type: "geo", x: 5000, y: 0 });
    editor.createPage({});
    const pageId = editor.getPages()[1].id;
    enterPage(editor, pageId);
    enterPage(editor, rootId);
    expect(editor.getCamera()).toMatchObject({ x: 0, y: 0, z: 1 });
  });

  it("moves keyboard focus back to the canvas", () => {
    const editor = createEditor();
    editor.createPage({});
    enterPage(editor, editor.getPages()[1].id);
    expect(document.activeElement).toBe(editor.getContainer());
  });

  it("ignores a page that no longer exists", () => {
    const editor = createEditor();
    const logError = vi.spyOn(console, "error").mockReturnValue();
    enterPage(editor, "page:gone" as TLPageId);
    expect(logError).not.toHaveBeenCalled();
    logError.mockRestore();
  });
});

describe("getPageLineage", () => {
  const nest = (editor: Editor, id: TLPageId, parentPageId: string): void => {
    editor.updatePage({ id, meta: { dgNested: { parentPageId } } });
  };

  it("stops at a deleted parent and at a cycle", () => {
    const editor = createEditor();
    const a = editor.getCurrentPageId();
    editor.createPage({ name: "B" });
    const b = editor.getPages()[1].id;

    nest(editor, a, "page:gone");
    expect(getPageLineage(editor, a).map((page) => page.id)).toEqual([a]);
    nest(editor, a, b);
    nest(editor, b, a);
    expect(getPageLineage(editor, a).map((page) => page.id)).toEqual([b, a]);
  });
});

describe("getPortalTargetId", () => {
  it("ignores malformed meta", () => {
    const withMeta = (meta: unknown): TLGeoShape => ({ meta }) as TLGeoShape;
    expect(getPortalTargetId(withMeta({}))).toBeUndefined();
    expect(getPortalTargetId(withMeta({ dgSubpage: null }))).toBeUndefined();
    expect(
      getPortalTargetId(withMeta({ dgSubpage: { targetPageId: 7 } })),
    ).toBeUndefined();
  });
});
