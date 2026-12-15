import type { OnloadArgs } from "roamjs-components/types";
import { updateBlock } from "roamjs-components/writes";
import { renderCanvasEmbedDialog } from "~/components/canvas/CanvasEmbedDialog";
import { createDiscourseNodeFromCommand } from "./registerCommandPaletteCommands";

type SlashCommandContext = {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  "block-uid": string;
  "window-id": string;
  indexes: [number, number];
};

type SlashCommand = {
  label: string;
  callback: (context: SlashCommandContext) => string | void;
};

type SlashCommandApi = {
  addCommand: (cmd: SlashCommand) => void;
  removeCommand: (cmd: { label: string }) => void;
};

const getSlashCommandApi = (): SlashCommandApi =>
  (window.roamAlphaAPI.ui as unknown as { slashCommand: SlashCommandApi })
    .slashCommand;

const getSlashCommands = (onloadArgs: OnloadArgs): SlashCommand[] => [
  {
    label: "DG: Embed canvas",
    callback: (context) => {
      const uid = context["block-uid"];
      if (!uid) return;
      renderCanvasEmbedDialog({
        onSelect: (title: string) => {
          void updateBlock({
            uid,
            text: `{{dg-canvas: [[${title}]]}}`,
          }).then(() => document.body.click());
        },
      });
    },
  },
  {
    label: "DG: Create/Insert discourse node",
    callback: (context) => {
      const blockUid = context["block-uid"];
      if (!blockUid) return;
      const triggerStart = context.indexes[0] - 1;
      createDiscourseNodeFromCommand({
        extensionAPI: onloadArgs.extensionAPI,
        insertTarget: {
          blockUid,
          windowId: context["window-id"] || "main-window",
          selectionStart: triggerStart,
          selectionEnd: triggerStart,
        },
      });
      // Roam replaces the "/" trigger with the returned string; "" removes it
      // so the page ref is inserted where the "/" was.
      return "";
    },
  },
];

export const registerSlashCommands = (onloadArgs: OnloadArgs): (() => void) => {
  const api = getSlashCommandApi();
  const commands = getSlashCommands(onloadArgs);
  for (const cmd of commands) api.addCommand(cmd);
  return () => {
    for (const { label } of commands) api.removeCommand({ label });
  };
};
