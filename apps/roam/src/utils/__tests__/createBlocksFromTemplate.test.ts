import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnloadArgs } from "roamjs-components/types";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  runQuery: vi.fn(),
  updateBlock: vi.fn(),
  createBlock: vi.fn(),
}));

vi.mock("roamjs-components/components/Toast", () => ({ render: vi.fn() }));
vi.mock("roamjs-components/writes/createBlock", () => ({
  default: mocks.createBlock,
}));
vi.mock("roamjs-components/writes/updateBlock", () => ({
  default: mocks.updateBlock,
}));
vi.mock("roamjs-components/queries/getFullTreeByParentUid", () => ({
  default: () => ({ children: [] }),
}));
vi.mock("roamjs-components/util/getSubTree", () => ({
  default: () => ({ uid: "legacy-template", children: [] }),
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

const run = (triggerSmartblock: () => Promise<unknown>) => {
  vi.stubGlobal("window", {
    roamjs: { extension: { smartblocks: { triggerSmartblock } } },
  });
  return createBlocksFromTemplate({
    templateChildren: [{ text: "<%DATE:today%>" }],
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
});
