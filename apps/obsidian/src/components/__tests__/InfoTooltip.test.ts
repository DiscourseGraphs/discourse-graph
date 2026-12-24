import { describe, expect, it, vi } from "vitest";
import { Component } from "obsidian";
import {
  getDismissalDocument,
  isFocusLeavingInfoDetails,
  isPressOutsideInfoDetails,
  watchInfoDetailsDismissal,
} from "~/components/InfoTooltip";

const trigger = { id: "trigger" } as unknown as Node;
const details = { id: "details" } as unknown as Node;
const elsewhere = { id: "elsewhere" } as unknown as Node;

const container: Pick<Node, "contains"> = {
  contains: (node) => node === trigger || node === details,
};

describe("isPressOutsideInfoDetails", () => {
  it("closes on a press outside the trigger and its details", () => {
    expect(isPressOutsideInfoDetails({ target: elsewhere, container })).toBe(
      true,
    );
  });

  it("leaves a press on the trigger to its click toggle", () => {
    expect(isPressOutsideInfoDetails({ target: trigger, container })).toBe(
      false,
    );
  });

  it("stays open on a press inside the details", () => {
    expect(isPressOutsideInfoDetails({ target: details, container })).toBe(
      false,
    );
  });

  it("closes on a press once the container has unmounted", () => {
    expect(
      isPressOutsideInfoDetails({ target: trigger, container: null }),
    ).toBe(true);
  });
});

describe("isFocusLeavingInfoDetails", () => {
  it("closes when Tab moves focus outside the control", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: elsewhere, container })).toBe(
      true,
    );
  });

  it("stays open when focus moves between the trigger and its details", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: details, container })).toBe(
      false,
    );
  });

  it("stays open when the window loses focus", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: null, container })).toBe(
      false,
    );
  });
});

describe("getDismissalDocument", () => {
  it("listens on the pop-out window that holds the control", () => {
    const popoutDocument = { id: "popout" } as unknown as Document;

    expect(getDismissalDocument({ ownerDocument: popoutDocument })).toBe(
      popoutDocument,
    );
  });

  it("falls back to the main document once the container has unmounted", () => {
    const mainDocument = { id: "main" } as unknown as Document;
    vi.stubGlobal("document", mainDocument);
    try {
      expect(getDismissalDocument(null)).toBe(mainDocument);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

type Listener = {
  type: string;
  callback: (event: { target: Node | null }) => void;
  capture: unknown;
};

/** The view's document, with just enough of the listener API to press on it. */
const createViewDocument = (): {
  document: Document;
  listeners: Listener[];
  press: (target: Node) => void;
} => {
  const listeners: Listener[] = [];
  const document = {
    addEventListener: (
      type: string,
      callback: Listener["callback"],
      capture: unknown,
    ) => listeners.push({ type, callback, capture }),
    removeEventListener: (
      type: string,
      callback: Listener["callback"],
      capture: unknown,
    ) => {
      const index = listeners.findIndex(
        (listener) =>
          listener.type === type &&
          listener.callback === callback &&
          listener.capture === capture,
      );
      if (index !== -1) listeners.splice(index, 1);
    },
  } as unknown as Document;
  return {
    document,
    listeners,
    press: (target) =>
      [...listeners].forEach((listener) => listener.callback({ target })),
  };
};

/** The control's wrapper: it holds the trigger and details, and reports window moves. */
const createDetailsContainer = (
  ownerDocument: Document,
): {
  container: HTMLElement;
  migrate: () => void;
  isWatchingWindow: () => boolean;
} => {
  let onMigrated: (() => void) | null = null;
  const container = {
    ownerDocument,
    contains: (node: Node | null) => node === trigger || node === details,
    onWindowMigrated: (callback: () => void) => {
      onMigrated = callback;
      return () => {
        onMigrated = null;
      };
    },
  } as unknown as HTMLElement;
  return {
    container,
    migrate: () => onMigrated?.(),
    isWatchingWindow: () => onMigrated !== null,
  };
};

const openDetails = (): {
  plugin: Component;
  view: ReturnType<typeof createViewDocument>;
  details: ReturnType<typeof createDetailsContainer>;
  onDismiss: ReturnType<typeof vi.fn>;
  stopWatching: () => void;
} => {
  const plugin = new Component();
  plugin.load();
  const view = createViewDocument();
  const detailsContainer = createDetailsContainer(view.document);
  const onDismiss = vi.fn();
  const stopWatching = watchInfoDetailsDismissal({
    owner: plugin,
    container: detailsContainer.container,
    onDismiss,
  });
  return { plugin, view, details: detailsContainer, onDismiss, stopWatching };
};

describe("watchInfoDetailsDismissal", () => {
  it("listens for presses in capture phase on the view's document", () => {
    const { view } = openDetails();

    expect(view.listeners).toEqual([
      expect.objectContaining({ type: "pointerdown", capture: true }),
    ]);
  });

  it("dismisses on a press outside the control, not inside it", () => {
    const { view, onDismiss } = openDetails();

    view.press(details);
    view.press(trigger);
    expect(onDismiss).not.toHaveBeenCalled();

    view.press(elsewhere);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("dismisses when the view moves to another window", () => {
    const { details: detailsContainer, onDismiss } = openDetails();

    detailsContainer.migrate();

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("stops listening when the details close or unmount", () => {
    const { view, details: detailsContainer, stopWatching } = openDetails();

    stopWatching();

    expect(view.listeners).toEqual([]);
    expect(detailsContainer.isWatchingWindow()).toBe(false);
  });

  it("stops listening when the plugin unloads while the details are open", () => {
    const {
      plugin,
      view,
      details: detailsContainer,
      stopWatching,
    } = openDetails();

    plugin.unload();

    expect(view.listeners).toEqual([]);
    expect(detailsContainer.isWatchingWindow()).toBe(false);
    expect(() => stopWatching()).not.toThrow();
  });

  it("still stops listening when the plugin has not loaded", () => {
    const plugin = new Component();
    const view = createViewDocument();
    const stopWatching = watchInfoDetailsDismissal({
      owner: plugin,
      container: createDetailsContainer(view.document).container,
      onDismiss: () => {},
    });

    stopWatching();

    expect(view.listeners).toEqual([]);
  });
});
