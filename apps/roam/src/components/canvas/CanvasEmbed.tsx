import React, { useState } from "react";
import { Button } from "@blueprintjs/core";
import posthog from "posthog-js";
import ExtensionApiContextProvider from "roamjs-components/components/ExtensionApiContext";
import { OnloadArgs } from "roamjs-components/types";
import renderWithUnmount from "roamjs-components/util/renderWithUnmount";
import getBlockUidFromTarget from "roamjs-components/dom/getBlockUidFromTarget";
import getUids from "roamjs-components/dom/getUids";
import getTextByBlockUid from "roamjs-components/queries/getTextByBlockUid";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import { TldrawCanvas } from "./Tldraw";

const BLOCK_TEXT_REGEX = /\{\{dg-canvas:\s*\[\[(.+?)\]\]\s*\}\}/i;

// Linked references (main window and sidebar) and Query Builder results can repeat one canvas many times.
const DEFERRED_CANVAS_EMBED_SELECTOR =
  ".rm-reference-main, .roamjs-query-results-view";

const extractCanvasTitle = (button: HTMLElement): string | null => {
  const blockUid = getBlockUidFromTarget(button);
  if (!blockUid) return null;
  const blockText = getTextByBlockUid(blockUid);
  if (!blockText) return null;
  const match = blockText.match(BLOCK_TEXT_REGEX);
  if (!match) return null;
  return match[1].trim();
};

const CanvasEmbedPlaceholder = ({
  children,
}: {
  children: React.ReactNode;
}) => (
  <div className="flex h-24 items-center justify-center gap-2 rounded-md border border-dashed border-gray-300 px-2 text-sm">
    {children}
  </div>
);

type EmbedLocation = { blockUid: string; windowId: string };

const loadedEmbeds = new Set<string>();
const getEmbedKey = (
  { blockUid, windowId }: EmbedLocation,
  title: string,
): string | null =>
  windowId ? `${window.location.hash}|${windowId}|${blockUid}|${title}` : null;

const handleEditBlock = (location: EmbedLocation) => {
  posthog.capture("Canvas Embed: Edit Block Clicked");
  void window.roamAlphaAPI.ui.setBlockFocusAndSelection({
    location: {
      "block-uid": location.blockUid,
      "window-id": location.windowId,
    },
  });
};

const CanvasEmbedChrome = ({
  title,
  location,
}: {
  title: string;
  location: EmbedLocation;
}) => (
  <div className="relative h-96 w-full">
    <TldrawCanvas title={title} />
    <Button
      className="absolute bottom-2 right-8 z-20"
      icon="edit"
      minimal
      small
      title="Edit Block"
      onClick={() => handleEditBlock(location)}
    />
  </div>
);

const DeferredCanvasEmbed = ({
  title,
  location,
}: {
  title: string;
  location: EmbedLocation;
}) => {
  const embedKey = getEmbedKey(location, title);
  const [loaded, setLoaded] = useState(
    () => !!embedKey && loadedEmbeds.has(embedKey),
  );
  if (loaded) return <CanvasEmbedChrome title={title} location={location} />;
  return (
    <CanvasEmbedPlaceholder>
      <Button
        className="min-w-0"
        icon="media"
        title={title}
        onClick={() => {
          posthog.capture("Canvas Embed: Load Clicked");
          if (embedKey) loadedEmbeds.add(embedKey);
          setLoaded(true);
        }}
      >
        <span className="block truncate">Load canvas: {title}</span>
      </Button>
      <Button
        icon="edit"
        minimal
        title="Edit Block"
        onClick={() => handleEditBlock(location)}
      />
    </CanvasEmbedPlaceholder>
  );
};

export const renderCanvasEmbed = (
  button: HTMLElement,
  onloadArgs: OnloadArgs,
) => {
  button.hidden = true;

  if (!button.parentElement) return;

  const title = extractCanvasTitle(button);
  if (!title) return;

  const pageUid = getPageUidByPageTitle(title);
  if (!pageUid) {
    const wrapper = document.createElement("div");
    button.parentElement.appendChild(wrapper);
    renderWithUnmount(
      <CanvasEmbedPlaceholder>{`Canvas not found: ${title}`}</CanvasEmbedPlaceholder>,
      wrapper,
    );
    return;
  }

  const location = getUids(button.closest<HTMLDivElement>(".roam-block"));

  const wrapper = document.createElement("div");
  wrapper.className = "dg-canvas-embed my-2 w-full overflow-hidden rounded-md";
  wrapper.onmousedown = (e: MouseEvent) => e.stopPropagation();
  button.parentElement.appendChild(wrapper);

  renderWithUnmount(
    <ExtensionApiContextProvider {...onloadArgs}>
      {button.closest(DEFERRED_CANVAS_EMBED_SELECTOR) ? (
        <DeferredCanvasEmbed title={title} location={location} />
      ) : (
        <CanvasEmbedChrome title={title} location={location} />
      )}
    </ExtensionApiContextProvider>,
    wrapper,
  );
};
