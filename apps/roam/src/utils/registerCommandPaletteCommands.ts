import { openQueryDrawer } from "~/components/QueryDrawer";
import { render as exportRender } from "~/components/Export";
import { render as renderToast } from "roamjs-components/components/Toast";
import { render as renderSimpleAlert } from "roamjs-components/components/SimpleAlert";
import { openShareNodeDialog } from "~/utils/openShareNodeDialog";
import { createBlock, updateBlock } from "roamjs-components/writes";
import {
  getCurrentPageUid,
  getBlockUidFromTarget,
} from "roamjs-components/dom";
import getPageTitleByPageUid from "roamjs-components/queries/getPageTitleByPageUid";
import { OnloadArgs } from "roamjs-components/types";
import getDiscourseNodes from "./getDiscourseNodes";
import fireQuery from "./fireQuery";
import { excludeDefaultNodes } from "~/utils/getDiscourseNodes";
import { render as renderSettings } from "~/components/settings/Settings";
import { SETTINGS_TAB_IDS } from "~/components/settings/utils/settingsTabs";
import { renderModifyNodeDialog } from "~/components/ModifyNodeDialog";
import getTextByBlockUid from "roamjs-components/queries/getTextByBlockUid";
import {
  getOverlayHandler,
  onPageRefObserverChange,
} from "./pageRefObserverHandlers";
import findDiscourseNode from "~/utils/findDiscourseNode";
import { createBlocksFromTemplate } from "~/utils/createDiscourseNode";
import getFullTreeByParentUid from "roamjs-components/queries/getFullTreeByParentUid";
import { HIDE_METADATA_KEY } from "~/data/userSettings";
import posthog from "posthog-js";
import {
  getDiscourseNodeSetting,
  getFeatureFlag,
  getPersonalSetting,
  setPersonalSetting,
  setPersonalSettingAsync,
  setGlobalSetting,
  isSyncEnabled,
  isNodeSharingEnabled,
} from "~/components/settings/utils/accessors";
import {
  DISCOURSE_NODE_KEYS,
  PERSONAL_KEYS,
  QUERY_KEYS,
} from "~/components/settings/utils/settingKeys";
import { InputTextNode } from "roamjs-components/types";
import { extractRef } from "roamjs-components/util";
import discourseConfigRef from "~/utils/discourseConfigRef";
import {
  getLeftSidebarPersonalSectionConfig,
  getLeftSidebarGlobalSectionConfig,
} from "~/utils/getLeftSidebarSettings";
import { getUidAndBooleanSetting } from "~/utils/getExportSettings";
import refreshConfigTree from "~/utils/refreshConfigTree";
import { refreshAndNotify } from "~/components/LeftSidebarView";
import { sectionsToBlockProps } from "~/components/settings/LeftSidebarPersonalSettings";
import { renderAdvancedNodeSearchDialog } from "~/components/AdvancedNodeSearchDialog/AdvancedSearchDialog";
import {
  getBlockSelection,
  insertPageRefAtRange,
} from "./advancedSearchFooterUtils";
import { renderDiscoverSharedNodesDialog } from "~/components/DiscoverSharedNodesDialog";
import { refreshAllImportedNodes } from "~/utils/refreshAllImportedNodes";
import { REFRESH_ERROR_TYPE } from "~/utils/refreshImportedNode";
import internalError from "~/utils/internalError";
import {
  getPagesWithBlockString,
  repairPagesWithBlockString,
} from "~/utils/repairPagesWithBlockString";

const REFRESH_ALL_TOAST_ID = "refresh-imported-nodes";
let isRefreshAllInFlight = false;

const PAGE_REPAIR_TOAST_ID = "repair-pages";
let isPageRepairInFlight = false;

const formatPageCount = (count: number): string =>
  `${count} ${count === 1 ? "page" : "pages"}`;

export const createDiscourseNodeFromCommand = (
  extensionAPI: OnloadArgs["extensionAPI"],
) => {
  posthog.capture("Discourse Node: Create Command Triggered");
  const focusedBlock = window.roamAlphaAPI.ui.getFocusedBlock();
  const uid = focusedBlock?.["block-uid"];
  const windowId = focusedBlock?.["window-id"] || "main-window";

  const { selectionStart, selectionEnd, selectedText } = uid
    ? getBlockSelection(uid)
    : { selectionStart: 0, selectionEnd: 0, selectedText: "" };

  renderModifyNodeDialog({
    mode: "create",
    nodeType: "",
    initialValue: { text: selectedText, uid: "" },
    extensionAPI,
    onSuccess: async (result) => {
      if (!uid) {
        renderToast({
          id: "create-discourse-node-command-no-block",
          content: "No block focused to insert a discourse node.",
        });
        return;
      }
      await insertPageRefAtRange({
        blockUid: uid,
        pageTitle: result.text,
        selectionEnd,
        selectionStart,
        windowId,
      });
      return;
    },
    onClose: () => {},
  });
};

export const convertPageToNodeFromCommand = (
  extensionAPI: OnloadArgs["extensionAPI"],
) => {
  posthog.capture("Discourse Node: Convert Command Triggered");
  const pageUid = getCurrentPageUid();
  if (!pageUid) {
    renderToast({
      id: "convert-page-no-page",
      content: "Navigate to a page to convert it to a discourse node.",
    });
    return;
  }

  const pageTitle = getPageTitleByPageUid(pageUid);
  if (!pageTitle) {
    renderToast({
      id: "convert-page-no-title",
      content: "Could not determine the current page title.",
    });
    return;
  }

  const existingNode = findDiscourseNode({ uid: pageUid, title: pageTitle });
  if (existingNode && existingNode.backedBy !== "default") {
    renderToast({
      id: "convert-page-already-node",
      content: `This page is already a ${existingNode.text} node.`,
    });
    return;
  }

  renderModifyNodeDialog({
    mode: "create",
    nodeType: "",
    initialValue: { text: pageTitle, uid: "" },
    extensionAPI,
    createOverride: async ({ formattedTitle, configPageUid }) => {
      await window.roamAlphaAPI.data.page.update({
        page: { uid: pageUid, title: formattedTitle },
      });

      const templateChildren =
        getDiscourseNodeSetting<InputTextNode[]>(configPageUid, [
          DISCOURSE_NODE_KEYS.template,
        ]) ?? [];
      if (templateChildren.length > 0) {
        const existingChildren = getFullTreeByParentUid(pageUid).children || [];
        await createBlocksFromTemplate({
          templateChildren,
          pageUid,
          order: existingChildren.length,
          discourseNodes: getDiscourseNodes(),
          configPageUid,
          extensionAPI,
          text: formattedTitle,
        });
      }

      return pageUid;
    },
    onSuccess: async () => {},
    onClose: () => {},
  });
};

export const registerCommandPaletteCommands = (onloadArgs: OnloadArgs) => {
  const { extensionAPI } = onloadArgs;

  const createQueryBlock = async () => {
    {
      const uid = window.roamAlphaAPI.ui.getFocusedBlock()?.["block-uid"];
      posthog.capture("Query Block: Create Command Triggered", {
        hasFocusedBlock: !!uid,
      });
      if (!uid) {
        renderToast({
          id: "query-builder-create-block",
          content: "Must be focused on a block to create a Query Block",
        });
        return;
      }

      // setTimeout is needed because sometimes block is left blank
      setTimeout(async () => {
        await updateBlock({
          uid,
          text: "{{query block}}",
          open: false,
        });
      }, 200);

      await createBlock({
        node: {
          text: "scratch",
          children: [
            { text: "custom" },
            { text: "selections" },
            {
              text: "conditions",
              children: [
                {
                  text: "clause",
                  children: [
                    {
                      text: "source",
                      children: [{ text: "node" }],
                    },
                    { text: "relation" },
                  ],
                },
              ],
            },
          ],
        },
        parentUid: uid,
      });
      document.querySelector("body")?.click();
      // TODO replace with document.body.dispatchEvent(new CustomEvent)
      setTimeout(() => {
        const el = document.querySelector(`.roam-block[id*="${uid}"]`);
        const conditionEl = el?.querySelector(
          ".roamjs-query-condition-relation",
        );
        const conditionInput = conditionEl?.querySelector(
          "input",
        ) as HTMLInputElement;
        conditionInput?.focus();
      }, 200);
    }
  };

  const openQueryDrawerWithArgs = () => {
    openQueryDrawer(onloadArgs);
  };

  const exportCurrentPage = () => {
    const pageUid = getCurrentPageUid();
    const pageTitle = getPageTitleByPageUid(pageUid);
    posthog.capture("Export: Current Page Command Triggered", {
      pageUid,
      pageTitle,
    });
    exportRender({
      results: [
        {
          uid: pageUid,
          text: pageTitle,
        },
      ],
      title: "Export Current Page",
      initialPanel: "export",
    });
  };

  const shareCurrentNode = () => {
    if (!isNodeSharingEnabled()) {
      renderToast({
        id: "share-node-sharing-disabled",
        content: "Node sharing must be enabled to publish discourse nodes.",
      });
      return;
    }

    const pageUid = getCurrentPageUid();
    if (!pageUid) {
      renderToast({
        id: "share-node-no-page",
        content: "Navigate to a discourse node page to share it.",
      });
      return;
    }

    const pageTitle = getPageTitleByPageUid(pageUid);
    if (!pageTitle) {
      renderToast({
        id: "share-node-no-title",
        content: "Could not determine the current page title.",
      });
      return;
    }

    const discourseNode = findDiscourseNode({ uid: pageUid, title: pageTitle });
    if (!discourseNode || discourseNode.backedBy !== "user") {
      renderToast({
        id: "share-node-not-a-node",
        content: "This page is not a publishable discourse node.",
      });
      return;
    }

    posthog.capture("Share Node: Current Node Command Triggered", {
      pageUid,
      nodeType: discourseNode.type,
    });

    openShareNodeDialog({
      uid: pageUid,
      title: pageTitle,
      nodeType: discourseNode.type,
    });
  };

  const exportDiscourseGraph = async () => {
    posthog.capture("Export: Discourse Graph Command Triggered");
    const discourseNodes = getDiscourseNodes().filter(excludeDefaultNodes);
    const results = await Promise.all(
      discourseNodes.map(async (d) => {
        const queryResults = await fireQuery({
          returnNode: "node",
          conditions: [
            {
              relation: "is a",
              source: "node",
              target: d.type,
              uid: window.roamAlphaAPI.util.generateUID(),
              type: "clause",
            },
          ],
          selections: [],
        });
        return queryResults.map((result) => ({ ...result, type: d.type }));
      }),
    );

    exportRender({
      results: results.flat(),
      title: "Export Discourse Graph",
      isExportDiscourseGraph: true,
      initialPanel: "export",
    });
  };

  const refreshCurrentQueryBuilder = () => {
    const target = document.activeElement as HTMLElement;
    const uid = getBlockUidFromTarget(target);
    posthog.capture("Query Block: Refresh Command Triggered", {
      uid: uid || "",
      hasUid: !!uid,
    });
    document.body.dispatchEvent(
      new CustomEvent("roamjs-query-builder:fire-query", { detail: uid }),
    );
  };

  const renderSettingsPopup = () => {
    posthog.capture("Settings: Open Command Triggered");
    renderSettings({ onloadArgs });
  };

  const discoverSharedNodes = () => {
    posthog.capture("Shared Nodes: Discover Command Triggered");
    renderDiscoverSharedNodesDialog({});
  };

  const refreshAllImportedNodesFromCommand = async (): Promise<void> => {
    if (!isNodeSharingEnabled()) {
      renderToast({
        id: "refresh-imported-nodes-sharing-disabled",
        content: "Node sharing must be enabled to refresh imported nodes.",
      });
      return;
    }
    if (isRefreshAllInFlight) {
      renderToast({
        id: "refresh-imported-nodes-already-running",
        content: "Imported nodes are already being refreshed.",
      });
      return;
    }
    isRefreshAllInFlight = true;

    posthog.capture("Refresh Imported Node: Refresh All Command Triggered");
    renderToast({
      id: REFRESH_ALL_TOAST_ID,
      content: "Refreshing imported nodes…",
      timeout: 0,
    });
    try {
      const { refreshed, skipped, failed, warnings } =
        await refreshAllImportedNodes();
      if (refreshed + skipped + failed === 0) {
        renderToast({
          id: REFRESH_ALL_TOAST_ID,
          content: "No imported nodes to refresh.",
        });
        return;
      }
      renderToast({
        id: REFRESH_ALL_TOAST_ID,
        intent: failed > 0 || warnings.length > 0 ? "warning" : "success",
        content: [
          `${refreshed} refreshed, ${skipped} skipped, ${failed} failed.`,
          ...warnings,
        ].join(" "),
      });
    } catch (error) {
      internalError({
        error,
        type: REFRESH_ERROR_TYPE,
        context: { operation: "refresh-all-imported-nodes" },
        sendEmail: false,
      });
      renderToast({
        id: REFRESH_ALL_TOAST_ID,
        intent: "danger",
        content: "Could not refresh imported nodes.",
      });
    } finally {
      isRefreshAllInFlight = false;
    }
  };

  const reportPageRepairError = (error: unknown): void => {
    internalError({ error, type: "Page Repair", sendEmail: false });
    renderToast({
      id: PAGE_REPAIR_TOAST_ID,
      intent: "danger",
      content: "Could not repair pages.",
    });
  };

  const repairPages = async (): Promise<void> => {
    if (isPageRepairInFlight) return;
    isPageRepairInFlight = true;
    try {
      const pages = await getPagesWithBlockString();
      renderToast({
        id: PAGE_REPAIR_TOAST_ID,
        content: `Repairing ${formatPageCount(pages.length)}…`,
        timeout: 0,
      });
      const { repaired, failures } = await repairPagesWithBlockString(pages);
      posthog.capture("Page Repair: Completed", {
        repaired,
        failed: failures.length,
      });
      renderToast({
        id: PAGE_REPAIR_TOAST_ID,
        intent: failures.length ? "warning" : "success",
        timeout: failures.length ? 0 : 5000,
        content: [
          `${repaired} repaired, ${failures.length} failed.`,
          ...failures.map(({ title, error }) => `${title}: ${error}`),
        ].join("\n\n"),
      });
    } finally {
      isPageRepairInFlight = false;
    }
  };

  const repairPagesFromCommand = async (): Promise<void> => {
    if (isPageRepairInFlight) {
      renderToast({
        id: "repair-pages-already-running",
        content: "Pages are already being repaired.",
      });
      return;
    }
    const pageCount = (await getPagesWithBlockString()).length;
    posthog.capture("Page Repair: Command Triggered", { pageCount });
    if (!pageCount) {
      renderToast({
        id: PAGE_REPAIR_TOAST_ID,
        content: "No pages need repair.",
      });
      return;
    }
    void renderSimpleAlert({
      content: `${formatPageCount(pageCount)} can't be renamed in Roam.\n\nThe repair deletes each page and creates it again with the same title, blocks, properties and links. To keep the links, it edits every block and page title that links to the page. Each repaired page gets a new created date and you as its author. It also loses its view type and its left sidebar shortcut.\n\nKeep Roam open and don't edit the graph until the repair finishes, and ask others in it to wait. The repair can overwrite or delete an edit made while it runs.`,
      confirmText: "Repair",
      onConfirm: () => void repairPages().catch(reportPageRepairError),
      onCancel: true,
    });
  };

  const toggleDiscourseContextOverlay = async () => {
    const currentValue = getPersonalSetting<boolean>([
      PERSONAL_KEYS.discourseContextOverlay,
    ]);
    const newValue = !currentValue;
    try {
      await extensionAPI.settings.set("discourse-context-overlay", newValue);
      setPersonalSetting([PERSONAL_KEYS.discourseContextOverlay], newValue);
    } catch (error) {
      const e = error as Error;
      renderToast({
        id: "discourse-context-overlay-toggle-error",
        content: `Failed to toggle discourse context overlay: ${e.message}`,
      });
      return;
    }
    const overlayHandler = getOverlayHandler(onloadArgs);
    onPageRefObserverChange(overlayHandler)(newValue);
    posthog.capture("Discourse Context Overlay: Toggled via Command", {
      enabled: newValue,
    });
    renderToast({
      id: "discourse-context-overlay-toggle",
      content: `Discourse context overlay ${newValue ? "enabled" : "disabled"}`,
    });
  };

  const toggleQueryMetadata = async () => {
    const currentValue = getPersonalSetting<boolean>([
      PERSONAL_KEYS.query,
      QUERY_KEYS.hideQueryMetadata,
    ]);
    const newValue = !currentValue;
    try {
      await extensionAPI.settings.set(HIDE_METADATA_KEY, newValue);
      setPersonalSetting(
        [PERSONAL_KEYS.query, QUERY_KEYS.hideQueryMetadata],
        newValue,
      );
    } catch (error) {
      const e = error as Error;
      renderToast({
        id: "query-metadata-toggle-error",
        content: `Failed to toggle query metadata: ${e.message}`,
      });
      return;
    }
    posthog.capture("Query Metadata: Toggled via Command", {
      hidden: newValue,
    });
    renderToast({
      id: "query-metadata-toggle",
      content: `Query metadata ${newValue ? "hidden" : "shown"}`,
    });
  };

  const addCommand = (label: string, callback: () => void) => {
    return extensionAPI.ui.commandPalette.addCommand({
      label,
      callback,
    });
  };

  // Roam organizes commands alphabetically
  void addCommand("DG: Convert current page to discourse node", () =>
    convertPageToNodeFromCommand(extensionAPI),
  );
  void addCommand("DG: Create/Insert discourse node", () =>
    createDiscourseNodeFromCommand(extensionAPI),
  );
  void addCommand("DG: Export - Current page", exportCurrentPage);
  void addCommand("DG: Export - Discourse graph", exportDiscourseGraph);
  void addCommand("DG: Open - Discourse settings", renderSettingsPopup);
  if (isSyncEnabled() || isNodeSharingEnabled()) {
    void addCommand(
      "DG: Refresh all imported nodes",
      () => void refreshAllImportedNodesFromCommand(),
    );
  }
  void addCommand(
    "DG: Repair pages that can't be renamed",
    () => void repairPagesFromCommand().catch(reportPageRepairError),
  );
  if (isNodeSharingEnabled()) {
    void addCommand("DG: Import shared nodes", discoverSharedNodes);
    void addCommand("DG: Share current node", shareCurrentNode);
  }
  if (getFeatureFlag("Advanced node search enabled")) {
    void addCommand("DG: Open Node Search", () => {
      posthog.capture("Node Search: Open Command Triggered");
      renderAdvancedNodeSearchDialog();
    });
  }
  void addCommand("DG: Open - Query drawer", openQueryDrawerWithArgs);
  void addCommand(
    "DG: Toggle - Discourse context overlay",
    toggleDiscourseContextOverlay,
  );
  void addCommand(
    "DG: Toggle - Hide query metadata",
    () => void toggleQueryMetadata(),
  );
  void addCommand("DG: Query block - Create", createQueryBlock);
  void addCommand("DG: Query block - Refresh", refreshCurrentQueryBuilder);

  // BETA used as key, will be removed with settings migration
  const leftSidebarEnabled = getUidAndBooleanSetting({
    tree: discourseConfigRef.tree,
    text: "(BETA) Left Sidebar",
  });
  if (leftSidebarEnabled.value) {
    const leftSidebarNode = discourseConfigRef.tree.find(
      (node) => node.text === "Left Sidebar",
    );
    const personalSections = getLeftSidebarPersonalSectionConfig(
      leftSidebarNode?.children || [],
    ).sections;

    for (const section of personalSections) {
      if (!section.childrenUid) continue;

      const sectionName = section.text.startsWith("((")
        ? getTextByBlockUid(extractRef(section.text)) || section.text
        : section.text;

      window.roamAlphaAPI.ui.blockContextMenu.addCommand({
        label: `DG: Favorites - Add to "${sectionName}" section`,
        callback: (props: { "block-uid": string }) => {
          void addBlockToPersonalSection({
            blockUid: props["block-uid"],
            sectionUid: section.uid,
            onloadArgs,
          });
        },
      });
    }

    const globalSection = getLeftSidebarGlobalSectionConfig(
      leftSidebarNode?.children || [],
    );
    if (globalSection.childrenUid) {
      window.roamAlphaAPI.ui.blockContextMenu.addCommand({
        label: "DG: Favorites - Add to Global section",
        callback: (props: { "block-uid": string }) => {
          void addBlockToGlobalSection({
            blockUid: props["block-uid"],
            globalChildrenUid: globalSection.childrenUid,
          });
        },
      });
    }
  }
};

const addBlockToPersonalSection = async ({
  blockUid,
  sectionUid,
  onloadArgs,
}: {
  blockUid: string;
  sectionUid: string;
  onloadArgs: OnloadArgs;
}) => {
  refreshConfigTree();
  const leftSidebarNode = discourseConfigRef.tree.find(
    (node) => node.text === "Left Sidebar",
  );
  const sections = getLeftSidebarPersonalSectionConfig(
    leftSidebarNode?.children || [],
  ).sections;
  const section = sections.find((s) => s.uid === sectionUid);
  if (!section?.childrenUid) return;

  const blockRef = `((${blockUid}))`;

  try {
    const newChildBlockUid = await createBlock({
      parentUid: section.childrenUid,
      order: "last",
      node: { text: blockRef },
    });

    const updatedSections = sections.map((s) =>
      s.uid === sectionUid
        ? {
            ...s,
            children: [
              ...(s.children || []),
              {
                text: blockRef,
                uid: newChildBlockUid,
                children: [],
                alias: { value: "" },
              },
            ],
          }
        : s,
    );

    await setPersonalSettingAsync(
      ["Left sidebar"],
      sectionsToBlockProps(updatedSections),
    );
    refreshAndNotify();
    renderSettings({
      onloadArgs,
      selectedTabId: SETTINGS_TAB_IDS.featuresLeftSidebar,
      expandedSectionUid: sectionUid,
    });
  } catch {
    renderToast({
      content: "Failed to add block to section",
      intent: "danger",
      id: "add-block-to-section-error",
    });
  }
};

const addBlockToGlobalSection = async ({
  blockUid,
  globalChildrenUid,
}: {
  blockUid: string;
  globalChildrenUid: string;
}) => {
  const blockRef = `((${blockUid}))`;

  try {
    await createBlock({
      parentUid: globalChildrenUid,
      order: "last",
      node: { text: blockRef },
    });

    refreshConfigTree();
    const updatedChildren = getLeftSidebarGlobalSectionConfig(
      discourseConfigRef.tree.find((n) => n.text === "Left Sidebar")
        ?.children || [],
    ).children;
    setGlobalSetting(
      ["Left sidebar", "Children"],
      updatedChildren.map((c) => c.text),
    );
    refreshAndNotify();
  } catch {
    renderToast({
      content: "Failed to add block to global section",
      intent: "danger",
      id: "add-block-to-global-section-error",
    });
  }
};
