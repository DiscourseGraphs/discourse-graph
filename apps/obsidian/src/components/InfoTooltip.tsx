import { useEffect, useId, useRef, useState } from "react";
import { setIcon, setTooltip } from "obsidian";

type InfoTooltipProps = {
  content: string;
  openOnClick?: boolean;
};

type InfoDetailsDocumentEvent =
  | { type: "pointerdown"; target: Node | null }
  | { type: "keydown"; key: string };

export const shouldCloseInfoDetails = ({
  event,
  container,
}: {
  event: InfoDetailsDocumentEvent;
  container: Pick<Node, "contains"> | null;
}): boolean => {
  if (event.type === "keydown") return event.key === "Escape";
  // A press on the trigger is inside the container, so its click toggles the details closed instead.
  return !container?.contains(event.target);
};

const InfoIcon = () => (
  <div ref={(el) => (el && setIcon(el, "info")) || undefined} />
);

const ICON_BUTTON_CLASS =
  "clickable-icon text-muted hover:text-normal flex h-4 w-4 items-center justify-center";

const ClickableInfoDetails = ({ content }: { content: string }) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const detailsId = useId();

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        shouldCloseInfoDetails({
          event: { type: "pointerdown", target: event.target as Node | null },
          container: containerRef.current,
        })
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        shouldCloseInfoDetails({
          event: { type: "keydown", key: event.key },
          container: containerRef.current,
        })
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // The details are positioned against the caller's nearest positioned ancestor, not this
  // icon, so the caller decides how wide they may grow in a narrow pane.
  return (
    <span ref={containerRef} className="inline-flex">
      <button
        type="button"
        aria-label="Details"
        aria-expanded={isOpen}
        aria-controls={isOpen ? detailsId : undefined}
        onClick={() => setIsOpen((open) => !open)}
        className={ICON_BUTTON_CLASS}
      >
        <InfoIcon />
      </button>
      {isOpen && (
        <div
          id={detailsId}
          className="border-modifier-border text-normal absolute left-0 top-full z-50 mt-1 w-max max-w-full rounded border bg-primary p-2 text-xs shadow-md"
        >
          {content}
        </div>
      )}
    </span>
  );
};

export const InfoTooltip = ({ content, openOnClick }: InfoTooltipProps) => {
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
