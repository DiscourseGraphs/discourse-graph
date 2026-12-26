import type { Editor } from "obsidian";
import { TFile } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import type DiscourseGraphPlugin from "~/index";
import type { DiscourseNode } from "~/types";
import {
  createDiscourseNode,
  extractNodeContent,
  formatNodeName,
  validateNodeTitle,
} from "~/utils/createNode";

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

describe("validateNodeTitle", () => {
  it.each([
    ["Arp2/3 KO", "EVD - {content}", "/"],
    ["4:1 hypoosmotic shock", "EVD - {content}", ":"],
    ["$\\alpha$-actinin KO", "EVD - {content}", "\\"],
    [CORE_TITLE, "Claims/CLM - {content}", "/"],
    [CORE_TITLE, "CLM: {content}", ":"],
  ])("rejects %s in the format %s and names %s", (title, format, char) => {
    const { isValid, error } = validateNodeTitle(
      title,
      nodeTypeWithFormat(format),
    );
    expect(isValid).toBe(false);
    expect(error).toContain(`invalid character: ${char}.`);
  });

  it("accepts a title Obsidian can save", () => {
    expect(
      validateNodeTitle(CORE_TITLE, nodeTypeWithFormat("EVD - {content}")),
    ).toEqual({ isValid: true });
  });
});

const UNSUPPORTED_PLACEHOLDER_FORMATS = [
  "EVD - {content} - {Source}",
  "CLM - {content} ({Year})",
  "{Source} - {content} - {Author} - {Source}",
  "(EVD) {content} - {Source}.",
];

describe("extractNodeContent", () => {
  it.each(UNSUPPORTED_PLACEHOLDER_FORMATS)(
    "reads the core title back from the file name local creation gives %s",
    (format) => {
      const fileName = formatNodeName(
        CORE_TITLE,
        nodeTypeWithFormat(format),
      )?.trim();
      expect(extractNodeContent(format, fileName ?? "")).toBe(CORE_TITLE);
    },
  );

  it.each(UNSUPPORTED_PLACEHOLDER_FORMATS)(
    "reads the core title back from the file name import gives %s",
    (format) => {
      const fileName = formatNodeName(CORE_TITLE, nodeTypeWithFormat(format))
        ?.replace(/\s+/g, " ")
        .trim();
      expect(extractNodeContent(format, fileName ?? "")).toBe(CORE_TITLE);
    },
  );

  it.each([
    ["EVD - REM sleep - aids recall -", "REM sleep - aids recall"],
    ["EVD - REM  sleep aids recall -", "REM  sleep aids recall"],
  ])("keeps the core title of %s whole", (fileName, expected) => {
    expect(extractNodeContent("EVD - {content} - {Source}", fileName)).toBe(
      expected,
    );
  });

  it.each([
    "EVD - REM sleep aids recall - @Walker 2017",
    "EVD - REM sleep aids recall - (.*?)",
    "EVD - REM sleep aids recall - ",
  ])(
    "still reads %s, named before local creation trimmed file names",
    (fileName) => {
      expect(extractNodeContent("EVD - {content} - {Source}", fileName)).toBe(
        CORE_TITLE,
      );
    },
  );

  it.each([" CLM - REM sleep aids recall", "CLM - REM sleep aids recall"])(
    "reads %s with a format that starts with a space",
    (fileName) => {
      expect(extractNodeContent(" CLM - {content}", fileName)).toBe(CORE_TITLE);
    },
  );

  it.each([
    [
      "CLM - {content}",
      "CLM - REM sleep  aids recall",
      "REM sleep  aids recall",
    ],
    ["CLM - {content}", "REM sleep aids recall", "REM sleep aids recall"],
    [
      "EVD - {Source}",
      "EVD - REM sleep aids recall",
      "EVD - REM sleep aids recall",
    ],
  ])(
    "reads the format %s and the file name %s as before",
    (format, fileName, expected) => {
      expect(extractNodeContent(format, fileName)).toBe(expected);
    },
  );
});

describe("createDiscourseNode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("names the file and the inserted link without the space an unsupported trailing placeholder leaves", async () => {
    const element = () => ({
      appendChild: vi.fn(),
      addEventListener: vi.fn(),
      classList: { add: vi.fn() },
    });
    vi.stubGlobal(
      "DocumentFragment",
      class {
        appendChild = vi.fn();
      },
    );
    vi.stubGlobal("createSpan", element);
    vi.stubGlobal("createEl", element);
    const create = vi.fn((path: string) => {
      const file = new TFile();
      file.path = path;
      return Promise.resolve(file);
    });
    const replaceSelection = vi.fn();

    const file = await createDiscourseNode({
      plugin: {
        app: {
          metadataCache: { getFirstLinkpathDest: () => null },
          vault: { create },
          fileManager: { processFrontMatter: vi.fn() },
        },
        settings: { nodesFolderPath: "" },
      } as unknown as DiscourseGraphPlugin,
      nodeType: nodeTypeWithFormat("EVD - {content} - {Source}"),
      text: CORE_TITLE,
      editor: {
        somethingSelected: () => true,
        replaceSelection,
      } as unknown as Editor,
    });

    expect(file?.path).toBe("EVD - REM sleep aids recall -.md");
    expect(replaceSelection).toHaveBeenCalledWith(
      "[[EVD - REM sleep aids recall -]]",
    );
  });

  it("rejects a title with a slash instead of treating it as a folder", async () => {
    const create = vi.fn();

    const file = await createDiscourseNode({
      plugin: {
        app: {
          metadataCache: { getFirstLinkpathDest: () => null },
          vault: { create },
        },
        settings: { nodesFolderPath: "" },
      } as unknown as DiscourseGraphPlugin,
      nodeType: nodeTypeWithFormat("EVD - {content}"),
      text: "Arp2/3 KO",
    });

    expect(file).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
