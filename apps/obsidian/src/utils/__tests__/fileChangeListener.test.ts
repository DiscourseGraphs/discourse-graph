import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type TAbstractFile } from "obsidian";
import type DiscourseGraphPlugin from "~/index";
import { FileChangeListener } from "~/utils/fileChangeListener";
import { syncDiscourseNodeChanges } from "~/utils/syncDgNodesToSupabase";

vi.mock("~/utils/syncDgNodesToSupabase", () => ({
  syncDiscourseNodeChanges: vi.fn(),
  cleanupOrphanedNodes: vi.fn(),
}));

const DEBOUNCE_DELAY_MS = 5000;
const NODE_TYPE_ID = "node-type-1";
const NOTE_PATH = "Claims/A claim.md";

type VaultHandler = (file: TAbstractFile, oldPath?: string) => void;

const setup = (): {
  listener: FileChangeListener;
  modify: (path: string) => void;
} => {
  const handlers = new Map<string, VaultHandler>();
  const plugin = {
    settings: { nodeTypes: [{ id: NODE_TYPE_ID }] },
    app: {
      vault: {
        on: (name: string, handler: VaultHandler) => {
          handlers.set(name, handler);
          return {};
        },
        offref: () => {},
      },
      metadataCache: {
        on: () => ({}),
        off: () => {},
        getFileCache: () => ({ frontmatter: { nodeTypeId: NODE_TYPE_ID } }),
      },
    },
  } as unknown as DiscourseGraphPlugin;

  const listener = new FileChangeListener(plugin);
  listener.initialize();

  return {
    listener,
    modify: (path) => {
      const handler = handlers.get("modify");
      if (!handler) throw new Error("No modify handler registered");
      handler(Object.assign(new TFile(), { path }));
    },
  };
};

describe("FileChangeListener", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(syncDiscourseNodeChanges).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("syncs a change queued for a path while that path is being processed", async () => {
    let finishFirstSync = (): void => {};
    vi.mocked(syncDiscourseNodeChanges)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirstSync = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    const { listener, modify } = setup();

    modify(NOTE_PATH);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_DELAY_MS);
    expect(syncDiscourseNodeChanges).toHaveBeenCalledTimes(1);

    modify(NOTE_PATH);
    finishFirstSync();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_DELAY_MS);

    expect(syncDiscourseNodeChanges).toHaveBeenCalledTimes(2);
    expect(vi.mocked(syncDiscourseNodeChanges).mock.calls[1]?.[1]).toEqual(
      new Map([[NOTE_PATH, ["content"]]]),
    );

    listener.cleanup();
  });
});
