import { type ReactElement, useEffect, useId, useRef, useState } from "react";
import { Component, setIcon, setTooltip } from "obsidian";
import { usePlugin } from "~/components/PluginContext";

type InfoTooltipProps = {
  content: string;
  openOnClick?: boolean;
};

// Focus moving to another element outside the control closes the details, so Tab doesn't leave
// them covering the view. A null target means the window lost focus, which leaves them open.
export const isFocusLeavingInfoDetails = ({
  nextFocus,
  container,
}: {
  nextFocus: Node | null;
  container: Pick<Node, "contains"> | null;
}): boolean => nextFocus !== null && !container?.contains(nextFocus);

export const isPressOutsideInfoDetails = ({
  target,
  container,
}: {
  target: Node | null;
  container: Pick<Node, "contains"> | null;
}): boolean =>
  // A press on the trigger is inside the container, so its click toggles the details closed instead.
  !container?.contains(target);

// Obsidian can move this view into a pop-out window, which has its own document.
export const getDismissalDocument = (
  container: Pick<Node, "ownerDocument"> | null,
): Document => container?.ownerDocument ?? document;

/**
 * Watches for the press or window move that dismisses open details, and returns the function that
 * stops watching. The watcher is a child of `owner`, so unloading the plugin also removes it.
 */
export const watchInfoDetailsDismissal = ({
  owner,
  container,
  onDismiss,
}: {
  owner: Pick<Component, "addChild" | "removeChild">;
  container: HTMLElement | null;
  onDismiss: () => void;
}): (() => void) => {
  const watcher = new Component();
  // Loaded first: unloading a component that was never loaded leaves its listeners attached.
  watcher.load();
  // Capture phase, so views that stop pointer events (such as a canvas) still close the details.
  watcher.registerDomEvent(
    getDismissalDocument(container),
    "pointerdown",
    (event) => {
      if (
        isPressOutsideInfoDetails({
          target: event.target as Node | null,
          container,
        })
      ) {
        onDismiss();
      }
    },
    true,
  );
  // The listener above belongs to the old window once the view moves to another one.
  const stopWatchingWindow = container?.onWindowMigrated(onDismiss);
  if (stopWatchingWindow) watcher.register(stopWatchingWindow);
  owner.addChild(watcher);
  return () => {
    owner.removeChild(watcher);
  };
};

const InfoIcon = (): ReactElement => (
  <div ref={(el) => (el && setIcon(el, "info")) || undefined} />
);

const ICON_BUTTON_CLASS =
  "clickable-icon text-muted hover:text-normal flex h-4 w-4 items-center justify-center";

const ClickableInfoDetails = ({
  content,
}: {
  content: string;
}): ReactElement => {
  const plugin = usePlugin();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Other plugins bundle their own React, whose ids would also start at `:r0:` in this document.
  const detailsId = `discourse-graphs-info-${useId()}`;

  useEffect(() => {
    if (!isOpen) return;
    return watchInfoDetailsDismissal({
      owner: plugin,
      container: containerRef.current,
      onDismiss: () => setIsOpen(false),
    });
  }, [isOpen, plugin]);

  // The details are positioned against the caller's nearest positioned ancestor, not this
  // icon, so the caller decides how wide they may grow in a narrow pane.
  // `--no-tooltip` stops Obsidian from showing the aria-label as a hover tooltip over the details.
  return (
    <span
      ref={containerRef}
      className="inline-flex"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !isOpen) return;
        // Obsidian otherwise also handles this Escape and moves focus to the editor.
        event.stopPropagation();
        // Focus may be on the details, which unmount; keep it on the control so Enter reopens them.
        buttonRef.current?.focus({ preventScroll: true });
        setIsOpen(false);
      }}
      onBlur={(event) => {
        if (
          isFocusLeavingInfoDetails({
            nextFocus: event.relatedTarget,
            container: containerRef.current,
          })
        ) {
          setIsOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label="Details"
        aria-expanded={isOpen}
        aria-controls={isOpen ? detailsId : undefined}
        aria-describedby={isOpen ? detailsId : undefined}
        onClick={() => setIsOpen((open) => !open)}
        className={`${ICON_BUTTON_CLASS} [--no-tooltip:true]`}
      >
        <InfoIcon />
      </button>
      {isOpen && (
        <div
          id={detailsId}
          // Focusable so a click on the text keeps focus here and Escape still closes it.
          tabIndex={-1}
          className="border-modifier-border text-normal absolute left-0 top-full z-50 mt-1 w-max max-w-full rounded border border-solid bg-primary p-2 text-xs shadow-md outline-none [overflow-wrap:anywhere]"
        >
          {content}
        </div>
      )}
    </span>
  );
};

export const InfoTooltip = ({
  content,
  openOnClick,
}: InfoTooltipProps): ReactElement => {
  if (openOnClick) return <ClickableInfoDetails content={content} />;

  return (
    <button
      ref={(el) => {
        if (el) setTooltip(el, content);
      }}
      className={ICON_BUTTON_CLASS}
    >
      <InfoIcon />
    </button>
  );
};
