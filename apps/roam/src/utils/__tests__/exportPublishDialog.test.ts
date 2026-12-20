// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ExportDialog from "~/components/Export";
import { EVERYONE_UID } from "@repo/database/lib/groups";
import { isWebPublishingEnabled } from "~/utils/webPublishing";

const mocks = vi.hoisted(() => ({
  getMyGroups: vi.fn(),
  getPublicEndpointIds: vi.fn(),
  getAllPublishedIdsByGroup: vi.fn(),
  publish: vi.fn(),
  getFeatureFlag: vi.fn(),
}));

vi.mock("@repo/database/lib/groups", () => ({
  EVERYONE_UID: "00000000-0000-0000-0000-000000000000",
  getMyGroups: mocks.getMyGroups,
  getPublicEndpointIds: mocks.getPublicEndpointIds,
}));
vi.mock("~/utils/publishNodesToGroups", () => ({
  getAllPublishedIdsByGroup: mocks.getAllPublishedIdsByGroup,
  publishNodeUidsWithTypeToGroups: mocks.publish,
}));
vi.mock("~/utils/supabaseContext", () => ({
  getLoggedInClient: () => Promise.resolve({}),
  getSupabaseContext: () => Promise.resolve({ spaceId: 42 }),
}));
vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: () => ({ globalSettings: {} }),
  getFeatureFlag: mocks.getFeatureFlag,
  isNodeSharingEnabled: () => true,
}));
// Keeps the real switch by default, so tests can opt in to web publishing being
// turned back on.
vi.mock("~/utils/webPublishing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/utils/webPublishing")>();
  return {
    ...actual,
    isWebPublishingEnabled: vi.fn(actual.isWebPublishingEnabled),
  };
});
vi.mock("~/utils/findDiscourseNode", () => ({
  default: () => ({ backedBy: "user", type: "claim" }),
}));
vi.mock("~/utils/getExportTypes", () => ({
  default: () => [{ name: "Markdown" }],
}));
vi.mock("~/utils/extensionSettings", () => ({
  getSetting: (_key: string, fallback: unknown) => fallback,
}));
vi.mock("roamjs-components/util/extensionApiContext", () => ({
  default: () => ({ settings: { get: () => undefined } }),
}));
vi.mock("roamjs-components/dom/getCurrentPageUid", () => ({
  default: () => "current",
}));
vi.mock("roamjs-components/queries/getPageTitleByPageUid", () => ({
  default: () => "Current page",
}));
vi.mock("roamjs-components/queries/getAllPageNames", () => ({
  default: () => [],
}));
vi.mock("roamjs-components/components/MenuItemSelect", () => ({
  default: () => null,
}));
vi.mock("roamjs-components/components/AutocompleteInput", () => ({
  default: () => null,
}));
vi.mock("roamjs-components/components/Toast", () => ({ render: vi.fn() }));
vi.mock("~/index", () => ({ DEFAULT_CANVAS_PAGE_FORMAT: "Canvas/*" }));
vi.mock("~/components/ExportGithub", () => ({ ExportGithub: () => null }));
vi.mock("~/components/ExportOptions", () => ({ default: () => null }));
vi.mock("~/components/StoredRelationsWarning", () => ({ default: () => null }));
vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/refreshConfigTree", () => ({ default: vi.fn() }));
vi.mock("~/utils/publishNodeAssets", () => ({
  summarizeAssetResults: () => ({ tooLarge: [], failed: [] }),
}));
vi.mock("~/utils/getDiscourseNodes", () => ({}));
vi.mock("~/utils/getDiscourseRelations", () => ({}));
vi.mock("~/components/canvas/DiscourseNodeUtil", () => ({}));
vi.mock("~/components/canvas/Tldraw", () => ({}));
vi.mock("~/components/canvas/useRoamStore", () => ({}));
vi.mock(
  "~/components/canvas/DiscourseRelationShape/discourseRelationMigrations",
  () => ({}),
);
vi.mock(
  "~/components/canvas/DiscourseRelationShape/DiscourseRelationBindings",
  () => ({}),
);
vi.mock(
  "~/components/canvas/DiscourseRelationShape/DiscourseRelationUtil",
  () => ({}),
);
vi.mock(
  "~/components/canvas/DiscourseRelationShape/DiscourseRelationTool",
  () => ({}),
);

let container: HTMLDivElement;
let root: Root;
const close = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("roamAlphaAPI", { graph: { name: "test-graph" } });
  mocks.getFeatureFlag.mockReturnValue(true);
  mocks.getMyGroups.mockResolvedValue([]);
  mocks.getAllPublishedIdsByGroup.mockResolvedValue({});
  mocks.getPublicEndpointIds.mockResolvedValue(new Set());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const showDialog = async (isOpen: boolean, uids: string[]): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    root.render(
      React.createElement(ExportDialog, {
        isOpen,
        onClose: close,
        results: uids.map((uid) => ({ uid, text: uid })),
        initialPanel: "publish",
      }),
    );
  });
};

const checkbox = (label: string): HTMLInputElement =>
  [...document.querySelectorAll("label")]
    .find((element) => element.textContent === label)!
    .querySelector<HTMLInputElement>("input[type=checkbox]")!;

const click = async (selector: string, text?: string): Promise<void> => {
  const element = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (candidate) => text === undefined || candidate.textContent === text,
  );
  expect(element).toBeDefined();
  await act(() => Promise.resolve().then(() => element!.click()));
};

it("hides the web option and publishes only to groups with the admin flag on", async () => {
  mocks.getMyGroups.mockResolvedValue([
    { id: "private", name: "Private group" },
  ]);
  mocks.getAllPublishedIdsByGroup.mockResolvedValue({ private: new Set() });
  mocks.publish.mockResolvedValue({
    publishedNodeUids: ["node"],
    failedUpsertUids: [],
    okGroupIds: ["private"],
    failedGroupIds: [],
    assetResults: [],
  });

  await showDialog(true, ["node"]);
  expect(document.body.textContent).not.toContain("Publish to the web");
  expect(mocks.getPublicEndpointIds).not.toHaveBeenCalled();

  await act(() =>
    Promise.resolve().then(() => checkbox("Private group").click()),
  );
  await click("button", "Publish");

  expect(mocks.publish).toHaveBeenCalledOnce();
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({ groupIds: ["private"] }),
  );
});

it("restores the checkbox on the next open after a confirmed public publish", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  const uid = "published";
  await showDialog(true, [uid]);
  const webCheckbox = () => checkbox("Publish to the web");
  expect(webCheckbox().checked).toBe(false);

  await act(() => Promise.resolve().then(() => webCheckbox().click()));
  await click("[role=tab]", "Export");
  await click("[role=tab]", "Publish");
  expect(webCheckbox().checked).toBe(true);
  expect(mocks.publish).not.toHaveBeenCalled();

  await click("button", "Publish");
  expect(mocks.publish).not.toHaveBeenCalled();
  mocks.publish.mockResolvedValue({
    publishedNodeUids: [uid],
    failedUpsertUids: [],
    okGroupIds: [EVERYONE_UID],
    failedGroupIds: [],
    assetResults: [],
  });
  await click("button", "Publish to the web");
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({ groupIds: [EVERYONE_UID] }),
  );
  expect(close).toHaveBeenCalledOnce();
  await showDialog(false, [uid]);

  mocks.getPublicEndpointIds.mockResolvedValue(new Set([uid]));
  await showDialog(true, [uid]);
  expect(webCheckbox().checked).toBe(true);
  expect(mocks.publish).toHaveBeenCalledOnce();

  await showDialog(false, [uid]);
  await showDialog(true, [uid, "unpublished"]);
  expect(webCheckbox().checked).toBe(false);
  expect(mocks.publish).toHaveBeenCalledOnce();
});

it("skips the public status lookup when web publishing is disabled", async () => {
  mocks.getFeatureFlag.mockReturnValue(false);

  await showDialog(true, ["published"]);

  expect(document.body.textContent).not.toContain("Publish to the web");
  expect(mocks.getPublicEndpointIds).not.toHaveBeenCalled();
});

it("keeps private groups available when the public status lookup fails", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getPublicEndpointIds.mockRejectedValue(new Error("Lookup failed"));
  mocks.getMyGroups.mockResolvedValue([
    { id: "private", name: "Private group" },
  ]);
  mocks.getAllPublishedIdsByGroup.mockResolvedValue({
    private: new Set(["published"]),
  });

  await showDialog(true, ["published"]);

  expect(checkbox("Private group").checked).toBe(true);
  expect(checkbox("Publish to the web").checked).toBe(false);
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(errorLog).toHaveBeenCalledWith(
    "Could not load web publishing status:",
    expect.any(Error),
  );
});
