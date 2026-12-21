import { describe, expect, it } from "vitest";
import type DiscourseGraphPlugin from "~/index";
import { isWebPublishingEnabled } from "~/utils/webPublishing";

describe("isWebPublishingEnabled", () => {
  it("is false even with the admin flag on", () => {
    expect(
      isWebPublishingEnabled({
        settings: { webPublishingEnabled: true },
      } as DiscourseGraphPlugin),
    ).toBe(false);
  });
});
