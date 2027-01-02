import { render as renderToast } from "roamjs-components/components/Toast";
import createBlock from "roamjs-components/writes/createBlock";
import deleteBlock from "roamjs-components/writes/deleteBlock";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import createPage from "roamjs-components/writes/createPage";
import getFullTreeByParentUid from "roamjs-components/queries/getFullTreeByParentUid";
import getSubTree from "roamjs-components/util/getSubTree";
import openBlockInSidebar from "roamjs-components/writes/openBlockInSidebar";
import getDiscourseNodes from "./getDiscourseNodes";
import resolveQueryBuilderRef from "./resolveQueryBuilderRef";
import { InputTextNode, OnloadArgs } from "roamjs-components/types";
import runQuery from "./runQuery";
import internalError from "./internalError";
import updateBlock from "roamjs-components/writes/updateBlock";
import posthog from "posthog-js";
import {
  getDiscourseNodeSetting,
  getPersonalSetting,
} from "~/components/settings/utils/accessors";
import {
  DISCOURSE_NODE_KEYS,
  PERSONAL_KEYS,
} from "~/components/settings/utils/settingKeys";

type Props = {
  text: string;
  configPageUid: string;
  newPageUid?: string;
  imageUrl?: string;
  extensionAPI?: OnloadArgs["extensionAPI"];
};

const stripTemplateUids = (nodes: InputTextNode[]): InputTextNode[] =>
  nodes.map((node) => {
    const nodeWithoutUid = { ...node };
    const { children } = nodeWithoutUid;
    delete nodeWithoutUid.uid;
    delete nodeWithoutUid.children;
    return {
      ...nodeWithoutUid,
      ...(children?.length ? { children: stripTemplateUids(children) } : {}),
    };
  });

const SMARTBLOCK_WAIT_MS = 5000;
const TEMPORARY_SMARTBLOCK_SOURCE_TEXT = "Temporary SmartBlock template";

// The temporary block stays on the node type page if the SmartBlock run never
// settles (a prompt left open, the tab closed mid-run). Its text must not match
// the "Template" lookup, so a leftover block is never read as the template.
const triggerSmartBlockFromPropsTemplate = async ({
  smartblocks,
  templateChildren,
  configPageUid,
  pageUid,
}: {
  smartblocks: NonNullable<Window["roamjs"]["extension"]["smartblocks"]>;
  templateChildren: InputTextNode[];
  configPageUid: string;
  pageUid: string;
}): Promise<void> => {
  const srcUid = await createBlock({
    node: {
      text: TEMPORARY_SMARTBLOCK_SOURCE_TEXT,
      children: stripTemplateUids(templateChildren),
    },
    parentUid: configPageUid,
    order: "last",
  }).catch((error: unknown) => {
    internalError({
      error,
      type: "SmartBlock template failed",
      userMessage: "Could not apply the SmartBlock template.",
    });
  });
  if (!srcUid) return;
  try {
    await smartblocks.triggerSmartblock({ srcUid, targetUid: pageUid });
  } finally {
    await deleteBlock(srcUid).catch((error: unknown) => {
      internalError({ error, type: "SmartBlock template cleanup failed" });
    });
  }
};

const handleImageCreation = async ({
  pageUid,
  discourseNodes,
  configPageUid,
  imageUrl,
  extensionAPI,
  text,
  templateReady,
}: {
  pageUid: string;
  discourseNodes: ReturnType<typeof getDiscourseNodes>;
  configPageUid: string;
  imageUrl?: string;
  extensionAPI?: OnloadArgs["extensionAPI"];
  text: string;
  templateReady?: Promise<unknown>;
}) => {
  const canvasSettings = Object.fromEntries(
    discourseNodes.map((n) => [n.type, { ...n.canvasSettings }]),
  );
  const {
    "query-builder-alias": qbAlias = "",
    "key-image": isKeyImage = "",
    "key-image-option": keyImageOption = "",
  } = canvasSettings[configPageUid] || {};

  if (isKeyImage && imageUrl) {
    const createOrUpdateImageBlock = async (imagePlaceholderUid?: string) => {
      const imageMarkdown = `![](${imageUrl})`;
      if (imagePlaceholderUid) {
        await updateBlock({
          uid: imagePlaceholderUid,
          text: imageMarkdown,
        });
      } else {
        await createBlock({
          node: { text: imageMarkdown },
          order: 0,
          parentUid: pageUid,
        });
      }
    };

    if (keyImageOption === "query-builder") {
      if (!extensionAPI) return;
      if (templateReady) {
        // The query must see the template's blocks. Bounded so a SmartBlock stuck on a prompt
        // can't hang conversion; on timeout the image is inserted at the top of the page.
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          templateReady,
          new Promise((resolve) => {
            timer = setTimeout(resolve, SMARTBLOCK_WAIT_MS);
          }),
        ]);
        clearTimeout(timer);
      }

      const parentUid = resolveQueryBuilderRef({ queryRef: qbAlias });
      const results = await runQuery({
        extensionAPI,
        parentUid,
        inputs: { NODETEXT: text, NODEUID: pageUid },
        useLocalQuery: true,
      });
      const imagePlaceholderUid = results.allProcessedResults[0]?.uid;
      await createOrUpdateImageBlock(imagePlaceholderUid);
    } else {
      await createOrUpdateImageBlock();
    }
  }
};

export const createBlocksFromTemplate = async ({
  templateChildren,
  pageUid,
  order = 0,
  discourseNodes,
  configPageUid,
  imageUrl,
  extensionAPI,
  text,
}: {
  templateChildren: InputTextNode[];
  pageUid: string;
  order?: number;
  discourseNodes: ReturnType<typeof getDiscourseNodes>;
  configPageUid: string;
  imageUrl?: string;
  extensionAPI?: OnloadArgs["extensionAPI"];
  text: string;
}) => {
  const createBlocks = async () => {
    await Promise.all(
      stripTemplateUids(templateChildren).map((node, templateOrder) =>
        createBlock({
          node,
          order: order + templateOrder,
          parentUid: pageUid,
        }),
      ),
    );

    await handleImageCreation({
      pageUid,
      discourseNodes,
      configPageUid,
      imageUrl,
      extensionAPI,
      text,
    });
  };

  const hasSmartBlockSyntax = (node: InputTextNode): boolean => {
    if (node.text.includes("<%")) return true;
    if (node.children) return node.children.some(hasSmartBlockSyntax);
    return false;
  };
  const useSmartBlocks = templateChildren.some(hasSmartBlockSyntax);
  const legacyTemplateNode = getSubTree({
    tree: getFullTreeByParentUid(configPageUid).children,
    key: "template",
  });
  const canUseLegacySmartBlock = legacyTemplateNode.children.length > 0;
  const smartblocks = window.roamjs?.extension?.smartblocks;

  if (useSmartBlocks && !smartblocks) {
    renderToast({
      content:
        "This template requires SmartBlocks. Enable SmartBlocks in Roam Depot to use this template.",
      id: "smartblocks-extension-disabled",
      intent: "warning",
    });
    await createBlocks();
  } else if (useSmartBlocks && smartblocks) {
    // SmartBlock errors must not block node creation.
    const templateReady = Promise.resolve()
      .then(() =>
        canUseLegacySmartBlock
          ? smartblocks.triggerSmartblock({
              srcUid: legacyTemplateNode.uid,
              targetUid: pageUid,
            })
          : triggerSmartBlockFromPropsTemplate({
              smartblocks,
              templateChildren,
              configPageUid,
              pageUid,
            }),
      )
      .catch(() => undefined);
    await handleImageCreation({
      pageUid,
      discourseNodes,
      configPageUid,
      imageUrl,
      extensionAPI,
      text,
      templateReady,
    });
  } else {
    await createBlocks();
  }
};

const createDiscourseNode = async ({
  text,
  configPageUid,
  newPageUid,
  imageUrl,
  extensionAPI,
}: Props) => {
  posthog.capture("Discourse Node: Created", {
    text: text,
  });
  const handleOpenInSidebar = (uid: string) => {
    const disableSidebarOpen = getPersonalSetting<boolean>([
      PERSONAL_KEYS.disableSidebarOpen,
    ]);
    if (disableSidebarOpen === true) {
      renderToast({
        id: "sidebar-open-disabled",
        content: "Node created",
        intent: "primary",
        timeout: 2000,
      });
      return;
    }
    void openBlockInSidebar(uid);
    setTimeout(() => {
      const sidebarTitle = document.querySelector(
        ".rm-sidebar-outline .rm-title-display",
      );
      sidebarTitle?.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true }),
      );
      setTimeout(() => {
        const ta = document.activeElement as HTMLTextAreaElement;
        if (ta.tagName === "TEXTAREA") {
          const index = ta.value.length;
          ta.setSelectionRange(index, index);
        }
      }, 1);
    }, 100);
  };

  const discourseNodes = getDiscourseNodes();
  const specification = discourseNodes?.find(
    (n) => n.type === configPageUid,
  )?.specification;
  // This handles blck-type and creates block in the DNP
  // but could have unintended consequences for other defined discourse nodes
  if (
    specification?.find(
      (spec) => spec.type === "clause" && spec.relation === "is in page",
    )
  ) {
    const blockUid = await createBlock({
      // TODO: for canvas, create in `Auto generated from ${title}`
      parentUid: window.roamAlphaAPI.util.dateToPageUid(new Date()),
      node: { text, uid: newPageUid },
    });
    handleOpenInSidebar(blockUid);
    return blockUid;
  }

  let pageUid: string;
  let isNewPage = false;

  if (newPageUid) {
    await createPage({ title: text, uid: newPageUid });
    pageUid = newPageUid;
    isNewPage = true;
  } else {
    const existingPageUid = getPageUidByPageTitle(text);
    if (existingPageUid) {
      pageUid = existingPageUid;
      isNewPage = false;
    } else {
      pageUid = await createPage({ title: text });
      isNewPage = true;
    }
  }

  // Skip template creation if the page already exists and has children
  const existingChildren = getFullTreeByParentUid(pageUid).children || [];
  if (!isNewPage && existingChildren.length > 0) {
    handleOpenInSidebar(pageUid);
    return pageUid;
  }

  const templateChildren =
    getDiscourseNodeSetting<InputTextNode[]>(configPageUid, [
      DISCOURSE_NODE_KEYS.template,
    ]) ?? [];

  await createBlocksFromTemplate({
    templateChildren,
    pageUid,
    discourseNodes,
    configPageUid,
    imageUrl,
    extensionAPI,
    text,
  });
  handleOpenInSidebar(pageUid);
  return pageUid;
};

export default createDiscourseNode;
