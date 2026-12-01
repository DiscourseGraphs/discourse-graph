import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnloadArgs } from "roamjs-components/types";

const flags = vi.hoisted(() => {
  (globalThis as { window?: unknown }).window = {
    roamAlphaAPI: { ui: { react: {} } },
  };
  return { sync: false, nodeSharing: false };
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

import { registerCommandPaletteCommands } from "~/utils/registerCommandPaletteCommands";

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
