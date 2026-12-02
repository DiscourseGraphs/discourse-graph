import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnloadArgs } from "roamjs-components/types";

const slashCommand = vi.hoisted(() => {
  const api = { addCommand: vi.fn(), removeCommand: vi.fn() };
  (globalThis as { window?: unknown }).window = {
    roamAlphaAPI: { ui: { slashCommand: api } },
  };
  return api;
});

vi.mock("~/utils/registerCommandPaletteCommands", () => ({
  createDiscourseNodeFromCommand: vi.fn(),
}));
vi.mock("~/components/canvas/CanvasEmbedDialog", () => ({
  renderCanvasEmbedDialog: vi.fn(),
}));

import { createDiscourseNodeFromCommand } from "~/utils/registerCommandPaletteCommands";
import { registerSlashCommands } from "~/utils/registerSlashCommands";

const EMBED_LABEL = "DG: Embed canvas";
const CREATE_LABEL = "DG: Create/Insert discourse node";

type SlashCallback = (context: {
  "block-uid": string;
  "window-id": string;
  indexes: [number, number];
}) => string | void;

const extensionAPI = {} as OnloadArgs["extensionAPI"];

const getCallback = (label: string): SlashCallback => {
  const calls = slashCommand.addCommand.mock.calls as [
    { label: string; callback: SlashCallback },
  ][];
  const registered = calls.find(([command]) => command.label === label);
  if (!registered) throw new Error(`${label} was not registered`);
  return registered[0].callback;
};

describe("registerSlashCommands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registers the canvas and create node commands", () => {
    registerSlashCommands({ extensionAPI } as OnloadArgs);

    const labels = (
      slashCommand.addCommand.mock.calls as [{ label: string }][]
    ).map(([command]) => command.label);
    expect(labels).toEqual([EMBED_LABEL, CREATE_LABEL]);
  });

  it("removes both commands when unregistered", () => {
    const unregister = registerSlashCommands({ extensionAPI } as OnloadArgs);
    unregister();

    expect(slashCommand.removeCommand.mock.calls).toEqual([
      [{ label: EMBED_LABEL }],
      [{ label: CREATE_LABEL }],
    ]);
  });

  describe("create node command", () => {
    it("inserts at the slash trigger start and removes the trigger text", () => {
      registerSlashCommands({ extensionAPI } as OnloadArgs);

      const result = getCallback(CREATE_LABEL)({
        "block-uid": "block-1",
        "window-id": "window-1",
        indexes: [21, 27],
      });

      expect(result).toBe("");
      expect(createDiscourseNodeFromCommand).toHaveBeenCalledWith({
        extensionAPI,
        insertTarget: {
          blockUid: "block-1",
          windowId: "window-1",
          selectionStart: 20,
          selectionEnd: 20,
        },
      });
    });

    it("does nothing without a block uid", () => {
      registerSlashCommands({ extensionAPI } as OnloadArgs);

      const result = getCallback(CREATE_LABEL)({
        "block-uid": "",
        "window-id": "window-1",
        indexes: [1, 1],
      });

      expect(result).toBeUndefined();
      expect(createDiscourseNodeFromCommand).not.toHaveBeenCalled();
    });

    it("falls back to the main window when Roam omits the window id", () => {
      registerSlashCommands({ extensionAPI } as OnloadArgs);

      getCallback(CREATE_LABEL)({
        "block-uid": "block-1",
        "window-id": "",
        indexes: [1, 1],
      });

      expect(createDiscourseNodeFromCommand).toHaveBeenCalledWith({
        extensionAPI,
        insertTarget: {
          blockUid: "block-1",
          windowId: "main-window",
          selectionStart: 0,
          selectionEnd: 0,
        },
      });
    });
  });
});
