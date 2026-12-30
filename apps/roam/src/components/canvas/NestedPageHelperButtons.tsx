import React from "react";
import {
  DefaultHelperButtons,
  DefaultHelperButtonsContent,
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiIcon,
  track,
  useEditor,
} from "tldraw";
import { enterPage, getPageLineage } from "./nestedPages";

const MAX_WIDTH = 512;
const MARGIN = 8;

const NestedPageBreadcrumb = track((): JSX.Element | null => {
  const editor = useEditor();
  const currentPage = editor.getCurrentPage();
  const ancestors = getPageLineage(editor, currentPage.id).slice(0, -1);
  if (!ancestors.length) return null;
  const parent = ancestors[ancestors.length - 1];

  return (
    <div
      className="pointer-events-auto flex items-center self-start overflow-hidden rounded shadow"
      style={{
        // tldraw's own panel colors, which follow its dark mode.
        background: "var(--color-panel)",
        color: "var(--color-text)",
        // The parent shrinks to its content, so a relative limit has no effect.
        maxWidth: Math.min(
          MAX_WIDTH,
          editor.getViewportScreenBounds().w - MARGIN * 2,
        ),
      }}
    >
      <TldrawUiButton
        type="icon"
        title={`Back to ${parent.name}`}
        onClick={() => enterPage(editor, parent.id)}
      >
        <TldrawUiButtonIcon icon="arrow-left" small />
      </TldrawUiButton>
      {ancestors.map(({ id, name }) => (
        <React.Fragment key={id}>
          <TldrawUiButton
            type="low"
            title={name}
            onClick={() => enterPage(editor, id)}
          >
            <span className="truncate">{name}</span>
          </TldrawUiButton>
          <TldrawUiIcon icon="chevron-right" small />
        </React.Fragment>
      ))}
      <span className="truncate px-2">{currentPage.name}</span>
    </div>
  );
});

export const NestedPageHelperButtons = (): JSX.Element => (
  <DefaultHelperButtons>
    <DefaultHelperButtonsContent />
    <NestedPageBreadcrumb />
  </DefaultHelperButtons>
);
