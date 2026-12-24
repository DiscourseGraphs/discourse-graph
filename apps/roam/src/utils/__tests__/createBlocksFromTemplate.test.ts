import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputTextNode, OnloadArgs } from "roamjs-components/types";
import toFlexRegex from "roamjs-components/util/toFlexRegex";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  runQuery: vi.fn(),
  updateBlock: vi.fn(),
  createBlock: vi.fn(),
  deleteBlock: vi.fn(),
  internalError: vi.fn(),
  legacyTemplate: {
    uid: "legacy-template",
    children: [{ text: "<%DATE:today%>" }],
  },
}));

vi.mock("roamjs-components/components/Toast", () => ({ render: vi.fn() }));
vi.mock("roamjs-components/writes/createBlock", () => ({
  default: mocks.createBlock,
}));
vi.mock("roamjs-components/writes/deleteBlock", () => ({
  default: mocks.deleteBlock,
}));
vi.mock("roamjs-components/writes/updateBlock", () => ({
  default: mocks.updateBlock,
}));
vi.mock("roamjs-components/queries/getFullTreeByParentUid", () => ({
  default: () => ({ children: [] }),
}));
vi.mock("roamjs-components/util/getSubTree", () => ({
  default: () => mocks.legacyTemplate,
}));
vi.mock("roamjs-components/queries/getPageUidByPageTitle", () => ({
  default: vi.fn(),
}));
vi.mock("roamjs-components/writes/createPage", () => ({ default: vi.fn() }));
vi.mock("roamjs-components/writes/openBlockInSidebar", () => ({
  default: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("~/components/settings/utils/accessors", () => ({
  getDiscourseNodeSetting: vi.fn(),
  getPersonalSetting: vi.fn(),
}));
vi.mock("~/utils/getDiscourseNodes", () => ({ default: vi.fn() }));
vi.mock("~/utils/internalError", () => ({ default: mocks.internalError }));
vi.mock("~/utils/resolveQueryBuilderRef", () => ({ default: () => "qb" }));
vi.mock("~/utils/runQuery", () => ({ default: mocks.runQuery }));

import { createBlocksFromTemplate } from "~/utils/createDiscourseNode";

const qbNode = {
  type: "node-type",
  canvasSettings: {
    "key-image": "true",
    "key-image-option": "query-builder",
    "query-builder-alias": "((qb))",
  },
};

const run = (
  triggerSmartblock: (args: unknown) => Promise<unknown>,
  templateChildren: InputTextNode[] = [{ text: "<%DATE:today%>" }],
) => {
  vi.stubGlobal("window", {
    roamjs: { extension: { smartblocks: { triggerSmartblock } } },
  });
  return createBlocksFromTemplate({
    templateChildren,
    pageUid: "page",
    discourseNodes: [qbNode] as never,
    configPageUid: "node-type",
    imageUrl: "https://img.png",
    extensionAPI: {} as OnloadArgs["extensionAPI"],
    text: "title",
  });
};

describe("createBlocksFromTemplate with a SmartBlock template", () => {
  beforeEach(() => {
    mocks.events.length = 0;
    mocks.runQuery.mockReset().mockImplementation(() => {
      mocks.events.push("query");
      return Promise.resolve({ allProcessedResults: [{ uid: "placeholder" }] });
    });
    mocks.updateBlock.mockReset().mockResolvedValue(undefined);
    mocks.createBlock.mockReset();
    mocks.deleteBlock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs the QB image query only after the SmartBlock has written the template", async () => {
    await run(async () => {
      await Promise.resolve();
      mocks.events.push("smartblock done");
    });
    expect(mocks.events).toEqual(["smartblock done", "query"]);
    expect(mocks.runQuery).toHaveBeenCalledWith(
      expect.objectContaining({ useLocalQuery: true }),
    );
    expect(mocks.updateBlock).toHaveBeenCalledWith({
      uid: "placeholder",
      text: "![](https://img.png)",
    });
  });

  it("stops waiting for a SmartBlock that never finishes", async () => {
    vi.useFakeTimers();
    try {
      const done = run(() => new Promise(() => {}));
      await vi.advanceTimersByTimeAsync(5000);
      await done;
      expect(mocks.runQuery).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still places the image when the SmartBlock throws synchronously", async () => {
    await expect(
      run(() => {
        throw new Error("boom");
      }),
    ).resolves.toBeUndefined();
    expect(mocks.updateBlock).toHaveBeenCalled();
  });

  it("still places the image when the SmartBlock fails", async () => {
    await expect(
      run(() => Promise.reject(new Error("boom"))),
    ).resolves.toBeUndefined();
    expect(mocks.updateBlock).toHaveBeenCalled();
  });

  it("runs the SmartBlock from the legacy Template block when it has content", async () => {
    const triggerSmartblock = vi.fn(() => Promise.resolve());

    await run(triggerSmartblock);

    expect(triggerSmartblock).toHaveBeenCalledWith({
      srcUid: "legacy-template",
      targetUid: "page",
    });
    expect(mocks.createBlock).not.toHaveBeenCalled();
    expect(mocks.deleteBlock).not.toHaveBeenCalled();
  });
});

describe("createBlocksFromTemplate with a SmartBlock template and no legacy Template content", () => {
  const legacyTemplate = { ...mocks.legacyTemplate };

  beforeEach(() => {
    mocks.events.length = 0;
    mocks.legacyTemplate = { uid: "", children: [] };
    mocks.runQuery.mockReset().mockImplementation(() => {
      mocks.events.push("query");
      return Promise.resolve({ allProcessedResults: [{ uid: "placeholder" }] });
    });
    mocks.updateBlock.mockReset().mockResolvedValue(undefined);
    mocks.createBlock.mockReset().mockImplementation(() => {
      mocks.events.push("source created");
      return Promise.resolve("temporary-source");
    });
    mocks.deleteBlock.mockReset().mockImplementation(() => {
      mocks.events.push("source deleted");
      return Promise.resolve("temporary-source");
    });
    mocks.internalError.mockReset();
  });

  afterEach(() => {
    mocks.legacyTemplate = legacyTemplate;
    vi.unstubAllGlobals();
  });

  it("runs the SmartBlock from a temporary copy of the props template, then deletes the copy", async () => {
    const triggerSmartblock = vi.fn(() => {
      mocks.events.push("smartblock done");
      return Promise.resolve();
    });

    await run(triggerSmartblock, [
      {
        text: "<%DATE:today%>",
        uid: "stored-uid",
        children: [{ text: "child", uid: "stored-child-uid" }],
      },
    ]);

    expect(mocks.createBlock).toHaveBeenCalledWith({
      node: {
        text: expect.any(String) as string,
        children: [{ text: "<%DATE:today%>", children: [{ text: "child" }] }],
      },
      parentUid: "node-type",
      order: "last",
    });
    expect(triggerSmartblock).toHaveBeenCalledWith({
      srcUid: "temporary-source",
      targetUid: "page",
    });
    expect(mocks.deleteBlock).toHaveBeenCalledWith("temporary-source");
    expect(mocks.events).toEqual([
      "source created",
      "smartblock done",
      "source deleted",
      "query",
    ]);
  });

  it("names the temporary block so the legacy Template lookup cannot match it", async () => {
    await run(() => Promise.resolve());

    const [{ node, parentUid }] = mocks.createBlock.mock.calls[0] as [
      { node: InputTextNode; parentUid: string },
    ];
    expect(parentUid).toBe("node-type");
    expect(toFlexRegex("template").test(node.text)).toBe(false);
  });

  it("uses the props template when the legacy Template block is empty", async () => {
    mocks.legacyTemplate = { uid: "legacy-template", children: [] };
    const triggerSmartblock = vi.fn(() => Promise.resolve());

    await run(triggerSmartblock);

    expect(triggerSmartblock).toHaveBeenCalledWith({
      srcUid: "temporary-source",
      targetUid: "page",
    });
  });

  it("deletes the temporary block without reporting when the SmartBlock fails", async () => {
    await expect(
      run(() => Promise.reject(new Error("boom"))),
    ).resolves.toBeUndefined();
    expect(mocks.deleteBlock).toHaveBeenCalledWith("temporary-source");
    expect(mocks.internalError).not.toHaveBeenCalled();
    expect(mocks.updateBlock).toHaveBeenCalled();
  });

  it("deletes the temporary block when the SmartBlock throws synchronously", async () => {
    await expect(
      run(() => {
        throw new Error("boom");
      }),
    ).resolves.toBeUndefined();
    expect(mocks.deleteBlock).toHaveBeenCalledWith("temporary-source");
  });

  it("reports to the user and skips the SmartBlock when the temporary block cannot be created", async () => {
    const error = new Error("boom");
    mocks.createBlock.mockReset().mockRejectedValue(error);
    const triggerSmartblock = vi.fn(() => Promise.resolve());

    await expect(run(triggerSmartblock)).resolves.toBeUndefined();

    expect(mocks.internalError).toHaveBeenCalledWith({
      error,
      type: "SmartBlock template failed",
      userMessage: "Could not apply the SmartBlock template.",
    });
    expect(triggerSmartblock).not.toHaveBeenCalled();
    expect(mocks.deleteBlock).not.toHaveBeenCalled();
    expect(mocks.updateBlock).toHaveBeenCalled();
  });

  it("reports without a user message when the temporary block cannot be deleted", async () => {
    const error = new Error("boom");
    mocks.deleteBlock.mockReset().mockRejectedValue(error);

    await expect(run(() => Promise.resolve())).resolves.toBeUndefined();

    expect(mocks.internalError).toHaveBeenCalledWith({
      error,
      type: "SmartBlock template cleanup failed",
    });
    expect(mocks.updateBlock).toHaveBeenCalled();
  });
});
