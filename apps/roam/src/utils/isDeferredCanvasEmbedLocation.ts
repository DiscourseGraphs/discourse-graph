// Linked references (main window and sidebar) and Query Builder results can repeat one
// canvas many times, so embeds there wait for a click instead of mounting tldraw.
const DEFERRED_CANVAS_EMBED_SELECTOR =
  ".rm-reference-main, .roamjs-query-results-view";

export const isDeferredCanvasEmbedLocation = (el: Element): boolean =>
  !!el.closest(DEFERRED_CANVAS_EMBED_SELECTOR);
