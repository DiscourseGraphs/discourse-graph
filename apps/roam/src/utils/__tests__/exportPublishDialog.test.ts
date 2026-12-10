// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ExportDialog, { type ExportDialogProps } from "~/components/Export";
import { EVERYONE_UID } from "@repo/database/lib/groups";
import type { NodeAssetResult } from "~/utils/publishNodeAssets";
import { isWebPublishingEnabled } from "~/utils/webPublishing";

const mocks = vi.hoisted(() => ({
  getMyGroups: vi.fn(),
  getPublicEndpointIds: vi.fn(),
  getSupabaseContext: vi.fn(),
  getAllPublishedIdsByGroup: vi.fn(),
  publish: vi.fn(),
  retryPublishedNodeAssets: vi.fn(),
  getFeatureFlag: vi.fn(),
  isNodeSharingEnabled: vi.fn(),
  findDiscourseNode: vi.fn(),
  readImportedSourceIdentity: vi.fn(),
  renderToast: vi.fn(),
  writeText: vi.fn(),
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
  getSupabaseContext: mocks.getSupabaseContext,
}));
vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: () => ({ globalSettings: {} }),
  getFeatureFlag: mocks.getFeatureFlag,
  isNodeSharingEnabled: mocks.isNodeSharingEnabled,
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
  default: mocks.findDiscourseNode,
}));
vi.mock("~/utils/importedSourceIdentity", () => ({
  readImportedSourceIdentity: mocks.readImportedSourceIdentity,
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
vi.mock("roamjs-components/components/Toast", () => ({
  render: mocks.renderToast,
}));
vi.mock("~/index", () => ({ DEFAULT_CANVAS_PAGE_FORMAT: "Canvas/*" }));
vi.mock("~/components/ExportGithub", () => ({ ExportGithub: () => null }));
vi.mock("~/components/ExportOptions", () => ({ default: () => null }));
vi.mock("~/components/StoredRelationsWarning", () => ({ default: () => null }));
vi.mock("~/utils/internalError", () => ({ default: vi.fn() }));
vi.mock("~/utils/refreshConfigTree", () => ({ default: vi.fn() }));
vi.mock("~/utils/publishNodeAssets", () => ({
  retryPublishedNodeAssets: mocks.retryPublishedNodeAssets,
  summarizeAssetResults: (results: NodeAssetResult[]) => ({
    tooLarge: [],
    failed: results.filter((result) => result.status === "failed"),
  }),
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
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: mocks.writeText },
  });
  mocks.getFeatureFlag.mockReturnValue(true);
  mocks.getSupabaseContext.mockResolvedValue({ spaceId: 42 });
  mocks.isNodeSharingEnabled.mockReturnValue(true);
  mocks.findDiscourseNode.mockReturnValue({ backedBy: "user", type: "claim" });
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
  Reflect.deleteProperty(navigator, "clipboard");
});

const showDialog = async ({
  isOpen = true,
  uids,
  initialPanel = "share",
}: {
  isOpen?: boolean;
  uids: string[];
  initialPanel?: ExportDialogProps["initialPanel"] | null;
}): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
    root.render(
      React.createElement(ExportDialog, {
        isOpen,
        onClose: close,
        results: uids.map((uid) => ({ uid, text: uid })),
        initialPanel: initialPanel ?? undefined,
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

const shareTabs = (): string[] =>
  [...document.querySelectorAll("[role=tab]")].map(
    (tab) => tab.textContent ?? "",
  );

const publicLink = (): HTMLInputElement | null =>
  document.querySelector("input[readonly]");

it("hides Share and publishes only to groups when the admin flag is on but web publishing is unavailable", async () => {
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

  await showDialog({ uids: ["node"] });
  expect(shareTabs()).toEqual(["Send To", "Export", "Publish"]);
  expect(
    document.querySelector('[role=tab][aria-selected="true"]')?.textContent,
  ).toBe("Publish");
  expect(document.body.textContent).not.toContain("Publish to the web");
  expect(document.body.textContent).not.toContain("Create link");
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

it("publishes one node only when Create link is clicked and copies the resulting URL", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  const uid = "published";
  await showDialog({ uids: [uid] });
  expect(shareTabs()[0]).toBe("Share");
  expect(
    document.querySelector('[role=tab][aria-selected="true"]')?.textContent,
  ).toBe("Share");
  expect(document.body.textContent).toContain("Forwarding the link");
  expect(publicLink()).toBeNull();
  expect(mocks.publish).not.toHaveBeenCalled();

  mocks.publish.mockResolvedValue({
    publishedNodeUids: [uid],
    failedUpsertUids: [],
    okGroupIds: [EVERYONE_UID],
    failedGroupIds: [],
    assetResults: [],
  });
  await click("button", "Create link");
  expect(mocks.publish).toHaveBeenCalledWith(
    expect.objectContaining({
      groupIds: [EVERYONE_UID],
      nodeUids: [{ uid, type: "claim" }],
    }),
  );
  expect(close).not.toHaveBeenCalled();
  const url = publicLink()?.value;
  expect(url).toMatch(/\/id\//);
  await click("button", "Copy link");
  expect(mocks.writeText).toHaveBeenCalledWith(url);
  expect(mocks.renderToast).toHaveBeenCalledWith(
    expect.objectContaining({ content: "Link copied", intent: "success" }),
  );

  await showDialog({ isOpen: false, uids: [uid] });

  mocks.getPublicEndpointIds.mockResolvedValue(new Set([uid]));
  await showDialog({ uids: [uid] });
  expect(publicLink()?.value).toBe(url);
  await click("button", "Copy link");
  expect(mocks.publish).toHaveBeenCalledOnce();
});

it("keeps existing groups available when the public status lookup fails", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getPublicEndpointIds.mockRejectedValue(new Error("Lookup failed"));
  mocks.getMyGroups.mockResolvedValue([
    { id: "private", name: "Private group" },
  ]);
  mocks.getAllPublishedIdsByGroup.mockResolvedValue({
    private: new Set(["published"]),
  });

  await showDialog({ uids: ["published"] });

  expect(document.body.textContent).toContain(
    "Could not check for a public link.",
  );
  await click("[role=tab]", "Publish");
  expect(checkbox("Private group").checked).toBe(true);
  expect(document.body.textContent).not.toContain("Publish to the web");
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(errorLog).toHaveBeenCalledWith(
    "Could not load web publishing status:",
    expect.any(Error),
  );
});

it.each([["one"], ["one", "two"]])(
  "publishes results only to the chosen group (%s)",
  async (...uids) => {
    vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
    mocks.getMyGroups.mockResolvedValue([
      { id: "private", name: "Private group" },
      { id: EVERYONE_UID, name: "Everyone" },
    ]);
    mocks.getAllPublishedIdsByGroup.mockResolvedValue({
      private: new Set(uids),
    });
    mocks.publish.mockResolvedValue({
      publishedNodeUids: uids,
      failedUpsertUids: [],
      okGroupIds: ["private"],
      failedGroupIds: [],
      assetResults: [],
    });
    await showDialog({ uids });
    if (uids.length > 1) {
      expect(shareTabs()).not.toContain("Share");
      expect(mocks.getPublicEndpointIds).not.toHaveBeenCalled();
    }
    await click("[role=tab]", "Publish");
    expect(checkbox("Private group").checked).toBe(true);
    expect(document.body.textContent).not.toContain("Everyone");
    await click("button", "Publish");
    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        groupIds: ["private"],
        nodeUids: uids.map((uid) => ({ uid, type: "claim" })),
      }),
    );
    expect(close).toHaveBeenCalledOnce();
  },
);

it("does not show a link when the public grant fails", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  mocks.publish.mockResolvedValue({
    publishedNodeUids: [],
    failedUpsertUids: [],
    okGroupIds: [],
    failedGroupIds: [EVERYONE_UID],
    assetResults: [],
  });
  await showDialog({ uids: ["one"] });
  await click("button", "Create link");
  expect(publicLink()).toBeNull();
  expect(document.querySelector("[role=alert]")?.textContent).toContain(
    "Could not create the link",
  );
  expect(mocks.writeText).not.toHaveBeenCalled();
});

it("does not offer web sharing for an imported node", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  mocks.readImportedSourceIdentity.mockReturnValue({ sourceNodeRid: "source" });
  await showDialog({ uids: ["imported"] });
  expect(shareTabs()).not.toContain("Share");
  expect(mocks.getPublicEndpointIds).not.toHaveBeenCalled();
});

it.each(["export", null] as const)(
  "waits for Share before checking for a public link from a local export (%s)",
  async (initialPanel) => {
    vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
    await showDialog({ uids: ["one"], initialPanel });
    expect(mocks.getSupabaseContext).not.toHaveBeenCalled();
    expect(mocks.getPublicEndpointIds).not.toHaveBeenCalled();

    await click("[role=tab]", "Share");
    expect(mocks.getPublicEndpointIds).toHaveBeenCalledOnce();
    await click("[role=tab]", "Export");
    await click("[role=tab]", "Share");
    expect(mocks.getPublicEndpointIds).toHaveBeenCalledOnce();
  },
);

it("retries failed files after reopening Share without publishing the node again", async () => {
  vi.mocked(isWebPublishingEnabled).mockReturnValue(true);
  mocks.retryPublishedNodeAssets.mockResolvedValue([]);
  mocks.publish.mockResolvedValue({
    publishedNodeUids: ["one"],
    failedUpsertUids: [],
    okGroupIds: [EVERYONE_UID],
    failedGroupIds: [],
    assetResults: [{ status: "failed", sourceRef: "file-url" }],
  });

  await showDialog({ uids: ["one"] });
  await click("button", "Create link");
  expect(publicLink()?.value).toMatch(/\/id\//);

  act(() => root.unmount());
  root = createRoot(container);
  mocks.getPublicEndpointIds.mockResolvedValue(new Set(["one"]));
  await showDialog({ uids: ["one"] });
  expect(publicLink()?.value).toMatch(/\/id\//);
  await click("button", "Retry files");
  expect(mocks.retryPublishedNodeAssets).toHaveBeenCalledWith(
    expect.objectContaining({
      spaceId: 42,
      sourceLocalId: "one",
      failedRefs: ["file-url"],
    }),
  );
  expect(mocks.publish).toHaveBeenCalledOnce();
  expect(document.body.textContent).not.toContain("Retry files");
});
