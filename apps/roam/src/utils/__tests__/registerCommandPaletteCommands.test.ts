import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnloadArgs } from "roamjs-components/types";

const flags = vi.hoisted(() => {
  const getFocusedBlock = vi.fn();
  (globalThis as { window?: unknown }).window = {
    roamAlphaAPI: { ui: { react: {}, getFocusedBlock } },
  };
  return { sync: false, nodeSharing: false, getFocusedBlock };
});

vi.mock("~/components/settings/utils/accessors", () => ({
  getFeatureFlag: vi.fn(() => false),
  setPersonalSetting: vi.fn(),
  setGlobalSetting: vi.fn(),
  isSyncEnabled: () => flags.sync,
  isNodeSharingEnabled: () => flags.nodeSharing,
}));
vi.mock("~/utils/getDiscourseNodes", () => ({
  default: vi.fn(),
  excludeDefaultNodes: vi.fn(),
}));
vi.mock("~/utils/pageRefObserverHandlers", () => ({
  getOverlayHandler: vi.fn(),
  onPageRefObserverChange: vi.fn(),
}));
vi.mock("~/components/Export", () => ({ render: vi.fn() }));
vi.mock("~/components/settings/Settings", () => ({ render: vi.fn() }));
vi.mock("~/components/AdvancedNodeSearchDialog/AdvancedSearchDialog", () => ({
  renderAdvancedNodeSearchDialog: vi.fn(),
}));
vi.mock("~/components/ModifyNodeDialog", () => ({
  default: vi.fn(),
  renderModifyNodeDialog: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("~/utils/advancedSearchFooterUtils", () => ({
  getBlockSelection: vi.fn(),
  insertPageRefAtRange: vi.fn(),
}));

import { renderModifyNodeDialog } from "~/components/ModifyNodeDialog";
import {
  getBlockSelection,
  insertPageRefAtRange,
} from "~/utils/advancedSearchFooterUtils";
import {
  createDiscourseNodeFromCommand,
  registerCommandPaletteCommands,
} from "~/utils/registerCommandPaletteCommands";

const IMPORT_COMMAND = "DG: Import shared nodes";

const registeredLabels = (): string[] => {
  const addCommand = vi.fn<(command: { label: string }) => Promise<void>>(() =>
    Promise.resolve(),
  );
  registerCommandPaletteCommands({
    extensionAPI: { ui: { commandPalette: { addCommand } } },
  } as unknown as OnloadArgs);
  return addCommand.mock.calls.map(([command]) => command.label);
};

describe("import shared nodes command registration", () => {
  beforeEach(() => {
    flags.sync = false;
    flags.nodeSharing = false;
  });

  it("registers with node sharing on and suggestive mode off", () => {
    flags.nodeSharing = true;
    expect(registeredLabels()).toContain(IMPORT_COMMAND);
  });

  it("registers with node sharing and suggestive mode both on", () => {
    flags.nodeSharing = true;
    flags.sync = true;
    expect(registeredLabels()).toContain(IMPORT_COMMAND);
  });

  it("does not register with node sharing off and suggestive mode on", () => {
    flags.sync = true;
    expect(registeredLabels()).not.toContain(IMPORT_COMMAND);
  });

  it("does not register with both flags off", () => {
    expect(registeredLabels()).not.toContain(IMPORT_COMMAND);
  });
});

describe("createDiscourseNodeFromCommand", () => {
  const extensionAPI = {} as OnloadArgs["extensionAPI"];

  type DialogProps = {
    initialValue: { text: string };
    onSuccess: (result: { text: string }) => Promise<void>;
  };

  const getDialogProps = (): DialogProps =>
    vi.mocked(renderModifyNodeDialog).mock
      .calls[0]?.[0] as unknown as DialogProps;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses the provided insert target without reading the focused block", async () => {
    createDiscourseNodeFromCommand({
      extensionAPI,
      insertTarget: {
        blockUid: "block-1",
        windowId: "window-1",
        selectionStart: 20,
        selectionEnd: 20,
      },
    });

    const dialog = getDialogProps();
    expect(dialog.initialValue.text).toBe("");
    await dialog.onSuccess({ text: "My Node" });

    expect(insertPageRefAtRange).toHaveBeenCalledWith({
      blockUid: "block-1",
      pageTitle: "My Node",
      selectionStart: 20,
      selectionEnd: 20,
      windowId: "window-1",
    });
    expect(getBlockSelection).not.toHaveBeenCalled();
    expect(flags.getFocusedBlock).not.toHaveBeenCalled();
  });

  it("falls back to the focused block selection and seeds the dialog with it", async () => {
    flags.getFocusedBlock.mockReturnValue({
      "block-uid": "focused-block",
      "window-id": "window-2",
    });
    vi.mocked(getBlockSelection).mockReturnValue({
      selectionStart: 3,
      selectionEnd: 8,
      selectedText: "hello",
    });

    createDiscourseNodeFromCommand({ extensionAPI });

    const dialog = getDialogProps();
    expect(dialog.initialValue.text).toBe("hello");
    await dialog.onSuccess({ text: "Hello Node" });

    expect(getBlockSelection).toHaveBeenCalledWith("focused-block");
    expect(insertPageRefAtRange).toHaveBeenCalledWith({
      blockUid: "focused-block",
      pageTitle: "Hello Node",
      selectionStart: 3,
      selectionEnd: 8,
      windowId: "window-2",
    });
  });
});
