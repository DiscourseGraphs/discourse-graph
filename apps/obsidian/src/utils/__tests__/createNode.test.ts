import { describe, expect, it } from "vitest";
import type { DiscourseNode } from "~/types";
import { formatNodeName } from "~/utils/createNode";

const CORE_TITLE = "REM sleep aids recall";

const nodeTypeWithFormat = (format: string): DiscourseNode => ({
  id: "evidence-type",
  name: "Evidence",
  format,
  created: 0,
  modified: 0,
});

describe("formatNodeName", () => {
  it.each([
    ["EVD - {content} - {Source}", "EVD - REM sleep aids recall - "],
    ["CLM - {content} ({Year})", "CLM - REM sleep aids recall ()"],
    [
      "{Source} - {content} - {Author} - {Source}",
      " - REM sleep aids recall -  - ",
    ],
    ["(EVD) {content} - {Source}.", "(EVD) REM sleep aids recall - ."],
  ])(
    "replaces the unsupported placeholders in %s with nothing and keeps the literal text",
    (format, expected) => {
      expect(formatNodeName(CORE_TITLE, nodeTypeWithFormat(format))).toBe(
        expected,
      );
    },
  );

  it.each([
    ["CLM - {content}", "CLM - REM sleep aids recall"],
    ["@{content}", "@REM sleep aids recall"],
    ["{content}", "REM sleep aids recall"],
  ])("formats the content-only format %s as before", (format, expected) => {
    expect(formatNodeName(CORE_TITLE, nodeTypeWithFormat(format))).toBe(
      expected,
    );
  });

  it.each(["CLM", "EVD - {Source}"])(
    "returns no title for %s, which has no {content}",
    (format) => {
      expect(formatNodeName(CORE_TITLE, nodeTypeWithFormat(format))).toBeNull();
    },
  );
});
