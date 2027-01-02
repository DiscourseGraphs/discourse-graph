import {
  createShapeId,
  Editor,
  isPageId,
  PageRecordType,
  TLGeoShape,
  TLPage,
  TLPageId,
  TLShape,
} from "tldraw";

const PORTAL_WIDTH = 460;
const PORTAL_HEIGHT = 340;

// A portal is a stock geo shape with `meta.dgSubpage`, and a nested page records
// its parent in `meta.dgNested`. An unknown shape type would stop older plugin
// versions from loading the canvas. The canvas MCP tools write the same keys.
const readPageId = (value: unknown, key: string): TLPageId | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const id = (value as Record<string, unknown>)[key];
  return typeof id === "string" && isPageId(id) ? id : undefined;
};

export const getPortalTargetId = (shape: TLShape): TLPageId | undefined =>
  readPageId(shape.meta.dgSubpage, "targetPageId");

export const getPortalTitle = (editor: Editor, shape: TLShape): string => {
  const targetId = getPortalTargetId(shape);
  return (
    (targetId && editor.getPage(targetId)?.name) || "Target page not found"
  );
};

/** Pages from the root to `pageId`, following each page's recorded parent. */
export const getPageLineage = (editor: Editor, pageId: TLPageId): TLPage[] => {
  const lineage: TLPage[] = [];
  let page = editor.getPage(pageId);
  // Nothing prevents `meta` from containing a cycle.
  while (page && !lineage.includes(page)) {
    lineage.unshift(page);
    const parentId = readPageId(page.meta.dgNested, "parentPageId");
    page = parentId && editor.getPage(parentId);
  }
  return lineage;
};

// A default camera alone can't tell an unvisited page from one never panned.
const pagesLeft = new WeakMap<Editor, Set<TLPageId>>();

/** Opens a page where the user left it, or fitted to the screen the first time. */
export const enterPage = (editor: Editor, pageId?: TLPageId): void => {
  if (!pageId || !editor.getPage(pageId)) return;
  const visited = pagesLeft.get(editor) ?? new Set<TLPageId>();
  pagesLeft.set(editor, visited.add(editor.getCurrentPageId()));
  editor.setCurrentPage(pageId);
  // The clicked button unmounts with its page, and keyboard focus goes with it.
  editor.getContainer().focus();

  const { x, y, z } = editor.getCamera();
  const bounds = editor.getCurrentPageBounds();
  const isFirstVisit = !visited.has(pageId) && x === 0 && y === 0 && z === 1;
  if (isFirstVisit && bounds) editor.zoomToBounds(bounds, { targetZoom: 1 });
};

/** Returns false, and creates nothing, at tldraw's page or shape limit. */
export const createPortal = (editor: Editor): boolean => {
  // tldraw skips a create at either limit without failing, which would leave a
  // portal without a page or a page without a portal.
  const { maxPages, maxShapesPerPage } = editor.options;
  if (editor.getPages().length >= maxPages) return false;
  if (editor.getCurrentPageShapeIds().size >= maxShapesPerPage) return false;

  const pageId = PageRecordType.createId();
  const portalId = createShapeId();
  const parentPageId = editor.getCurrentPageId();
  const { center } = editor.getViewportPageBounds();

  editor.mark("create portal");
  editor.run(() => {
    editor.createPage({
      id: pageId,
      name: "Sub-canvas",
      meta: { dgNested: { parentPageId } },
    });
    editor.createShape<TLGeoShape>({
      id: portalId,
      type: "geo",
      // Without a parent, tldraw would place the portal in any frame under it.
      parentId: parentPageId,
      x: center.x - PORTAL_WIDTH / 2,
      y: center.y - PORTAL_HEIGHT / 2,
      meta: { dgSubpage: { targetPageId: pageId } },
      props: {
        geo: "rectangle",
        w: PORTAL_WIDTH,
        h: PORTAL_HEIGHT,
        color: "violet",
        fill: "semi",
        font: "sans",
        // Only older plugin versions show this label.
        text: `⤵ ${editor.getPage(pageId)?.name}`,
      },
    });
    editor.select(portalId);
  });
  return true;
};
