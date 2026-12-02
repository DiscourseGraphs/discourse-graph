import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  (globalThis as { window: unknown }).window = {
    roamAlphaAPI: {
      util: { generateUID: () => "generated-uid" },
      user: { uid: () => "user-uid" },
      pull: () => ({
        ":block/children": [
          { ":block/uid": "personal-block-uid", ":block/string": "user-uid" },
        ],
      }),
    },
  };
  return {
    getBlockProps: vi.fn(),
    setBlockProps: vi.fn(),
    setBlockPropsAsync: vi.fn(),
    internalError: vi.fn(),
  };
});

vi.mock("~/utils/getBlockProps", () => ({
  default: mocks.getBlockProps,
  normalizeProps: (value: unknown) => value,
}));
vi.mock("~/utils/setBlockProps", () => ({
  default: mocks.setBlockProps,
  setBlockPropsAsync: mocks.setBlockPropsAsync,
}));
vi.mock("~/utils/internalError", () => ({
  default: mocks.internalError,
}));

import { setPersonalSettingAsync } from "~/components/settings/utils/accessors";

describe("setPersonalSettingAsync", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getBlockProps.mockReturnValue({});
    (globalThis as { window: unknown }).window = {
      roamAlphaAPI: {
        user: { uid: () => "user-uid" },
        pull: () => ({
          ":block/children": [
            { ":block/uid": "personal-block-uid", ":block/string": "user-uid" },
          ],
        }),
      },
    };
  });

  it("resolves only after setBlockPropsAsync completes", async () => {
    let resolveWrite: (() => void) | undefined;
    mocks.setBlockPropsAsync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    const sections = [
      {
        name: "Favorites",
        Children: [{ uid: "((block-1))", Alias: "" }],
      },
    ];

    let settled = false;
    const pending = setPersonalSettingAsync(["Left sidebar"], sections).then(
      () => {
        settled = true;
      },
    );

    await Promise.resolve();
    expect(mocks.setBlockPropsAsync).toHaveBeenCalledWith(
      "personal-block-uid",
      { "Left sidebar": sections },
      false,
    );
    expect(settled).toBe(false);

    resolveWrite?.();
    await pending;
    expect(settled).toBe(true);
  });

  it("does not write when keys are empty", async () => {
    await setPersonalSettingAsync([], []);
    expect(mocks.internalError).toHaveBeenCalled();
    expect(mocks.setBlockPropsAsync).not.toHaveBeenCalled();
  });

  it("propagates rejections from setBlockPropsAsync", async () => {
    mocks.setBlockPropsAsync.mockRejectedValue(new Error("write failed"));

    await expect(setPersonalSettingAsync(["Left sidebar"], [])).rejects.toThrow(
      "write failed",
    );
  });
});
