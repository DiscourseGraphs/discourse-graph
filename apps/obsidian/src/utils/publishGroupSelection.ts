import { Notice, type FrontMatterCache, type TFile } from "obsidian";
import {
  EVERYONE_UID,
  getAvailableGroupIds,
  getMyGroups,
  type MyGroup,
} from "@repo/database/lib/groups";
import { spaceUriAndLocalIdToRid } from "@repo/database/lib/rid";
import { displayUrlForRid } from "@repo/utils/execContext";
import type DiscourseGraphPlugin from "~/index";
import { PublishGroupSuggestModal } from "~/components/PublishGroupSuggestModal";
import { ConfirmationModal } from "~/components/ConfirmationModal";
import { getLocalSpaceUri, getLoggedInClient } from "~/utils/supabaseContext";
import {
  getPublishedToGroups,
  publishNode,
  publishNodeToGroup,
} from "~/utils/publishNode";
import { syncAllNodesAndRelations } from "~/utils/syncDgNodesToSupabase";
import { isWebPublishingEnabled } from "~/utils/webPublishing";

export type PublishGroupOption = MyGroup & {
  isPublished: boolean;
};

export const PUBLISH_TO_ALL_ITEM_ID = "__publish_to_all_groups__";

export type PublishGroupSuggestItem = PublishGroupOption & {
  isPublishToAll?: boolean;
  isPublishToWeb?: boolean;
};

export const PUBLISH_TO_WEB_LABEL = "Publish to the web";

export { getPublishedToGroups };

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const notifyPublishError = (error: unknown): void => {
  new Notice(`Publish failed: ${getErrorMessage(error)}`, 5000);
  console.error("Publish failed:", error);
};

export const getUnpublishedGroups = (
  groups: PublishGroupOption[],
): PublishGroupOption[] => groups.filter((group) => !group.isPublished);

export const getPublishToAllTitle = (unpublishedCount: number): string =>
  unpublishedCount === 0
    ? "Already published to all groups"
    : `Publish to ${unpublishedCount} group${unpublishedCount === 1 ? "" : "s"}`;

export const isPublishedToWeb = (
  frontmatter: FrontMatterCache | Record<string, unknown>,
): boolean => getPublishedToGroups(frontmatter).includes(EVERYONE_UID);

export const buildPublishGroupPickerItems = ({
  groups,
  publishedToWeb,
  webEnabled,
}: {
  groups: PublishGroupOption[];
  publishedToWeb: boolean;
  webEnabled: boolean;
}): PublishGroupSuggestItem[] => {
  const unpublishedGroups = getUnpublishedGroups(groups);
  return [
    ...(webEnabled
      ? [
          {
            id: EVERYONE_UID,
            name: PUBLISH_TO_WEB_LABEL,
            isPublished: publishedToWeb,
            isPublishToWeb: true,
          },
        ]
      : []),
    {
      id: PUBLISH_TO_ALL_ITEM_ID,
      name: "Publish to all groups",
      isPublished: unpublishedGroups.length === 0,
      isPublishToAll: true,
    },
    ...groups,
  ];
};

export const isPublishToWebItem = (
  item: PublishGroupSuggestItem,
): item is PublishGroupSuggestItem & { isPublishToWeb: true } =>
  item.isPublishToWeb === true;

export const isPublishToAllItem = (
  item: PublishGroupSuggestItem,
): item is PublishGroupSuggestItem & { isPublishToAll: true } =>
  item.isPublishToAll === true;

export const loadMyGroups = async (
  plugin: DiscourseGraphPlugin,
): Promise<MyGroup[]> => {
  const client = await getLoggedInClient(plugin);
  if (!client) {
    throw new Error("Cannot connect to database");
  }
  return getMyGroups(client);
};

export const withPublishedState = (
  groups: MyGroup[],
  publishedToGroups: string[],
): PublishGroupOption[] =>
  groups.map((group) => ({
    ...group,
    isPublished: publishedToGroups.includes(group.id),
  }));

export const publishNodeToSelectedGroup = async ({
  plugin,
  file,
  frontmatter,
  groupId,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
  frontmatter: FrontMatterCache | Record<string, unknown>;
  groupId: string;
}): Promise<void> => {
  const publishedToGroups = getPublishedToGroups(frontmatter);
  if (publishedToGroups.includes(groupId)) {
    throw new Error("Already shared with this group");
  }

  if (!frontmatter.nodeInstanceId) {
    throw new Error("Please sync the node first");
  }

  await publishNode({
    plugin,
    file,
    frontmatter: frontmatter as FrontMatterCache,
    groupId,
  });
};

export const publishNodeToAllGroups = async ({
  plugin,
  file,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
}): Promise<number> => {
  const frontmatter = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  if (!frontmatter) {
    throw new Error("File metadata not available");
  }

  const client = await getLoggedInClient(plugin);
  if (!client) {
    throw new Error("Cannot connect to database");
  }

  const memberGroupIds = await getAvailableGroupIds(client);
  const existingPublish = getPublishedToGroups(frontmatter);
  const toPublish = memberGroupIds.filter(
    (groupId) => !existingPublish.includes(groupId),
  );

  if (toPublish.length === 0) {
    return 0;
  }

  if (!frontmatter.nodeInstanceId) {
    throw new Error("Please sync the node first");
  }

  await syncAllNodesAndRelations(plugin);

  for (const groupId of toPublish) {
    await publishNodeToGroup({
      plugin,
      file,
      frontmatter,
      myGroup: groupId,
      skipFrontmatterUpdate: true,
    });
  }

  await plugin.app.fileManager.processFrontMatter(
    file,
    (fm: Record<string, unknown>) => {
      const current = getPublishedToGroups(fm);
      fm.publishedToGroups = [...new Set([...current, ...toPublish])];
    },
  );

  return toPublish.length;
};

export const publishToSelectedGroupWithNotice = async ({
  plugin,
  file,
  groupId,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
  groupId: string;
}): Promise<void> => {
  const frontmatter = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  if (!frontmatter) {
    throw new Error("File metadata not available");
  }

  await publishNodeToSelectedGroup({
    plugin,
    file,
    frontmatter,
    groupId,
  });
  new Notice("Published successfully", 3000);
};

export const publishToAllGroupsWithNotice = async ({
  plugin,
  file,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
}): Promise<void> => {
  const publishedCount = await publishNodeToAllGroups({ plugin, file });
  if (publishedCount === 0) {
    new Notice("Already published to all groups", 3000);
    return;
  }
  new Notice(
    `Published to ${publishedCount} group${publishedCount === 1 ? "" : "s"}`,
    3000,
  );
};

const nodeDisplayUrl = (plugin: DiscourseGraphPlugin, nodeId: string): string =>
  displayUrlForRid(
    spaceUriAndLocalIdToRid(getLocalSpaceUri(plugin.app), nodeId, "note"),
  );

const confirmWebPublish = (plugin: DiscourseGraphPlugin): Promise<boolean> => {
  return new Promise((resolve) => {
    new ConfirmationModal(plugin.app, {
      title: PUBLISH_TO_WEB_LABEL,
      message:
        "Anyone with the link will be able to read this node, its type, and its relations to other public nodes. Search engines may index it.",
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    }).open();
  });
};

export const publishToWebWithNotice = async ({
  plugin,
  file,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
}): Promise<void> => {
  if (!isWebPublishingEnabled(plugin) || !(await confirmWebPublish(plugin)))
    return;
  const frontmatter = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  if (!frontmatter) {
    throw new Error("File metadata not available");
  }
  const nodeId = frontmatter.nodeInstanceId as string | undefined;
  if (!nodeId) {
    throw new Error("Please sync the node first");
  }
  await syncAllNodesAndRelations(plugin);
  await publishNodeToGroup({
    plugin,
    file,
    frontmatter,
    myGroup: EVERYONE_UID,
  });
  const message = document.createDocumentFragment();
  message.appendText("Published to the web. ");
  message.createEl("a", {
    text: "Open published node",
    href: nodeDisplayUrl(plugin, nodeId),
    attr: { target: "_blank", rel: "noopener noreferrer" },
  });
  new Notice(message, 0);
};

export const openPublishGroupPicker = async ({
  plugin,
  file,
}: {
  plugin: DiscourseGraphPlugin;
  file: TFile;
}): Promise<void> => {
  let groups: PublishGroupOption[];
  let publishedToWeb: boolean;
  try {
    const myGroups = await loadMyGroups(plugin);
    const frontmatter =
      plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    groups = withPublishedState(myGroups, getPublishedToGroups(frontmatter));
    publishedToWeb = isPublishedToWeb(frontmatter);
  } catch (error) {
    new Notice(getErrorMessage(error), 5000);
    return;
  }

  const webEnabled = isWebPublishingEnabled(plugin);
  if (!groups.length && !webEnabled) {
    new Notice("You are not a member of any groups", 5000);
    return;
  }
  new PublishGroupSuggestModal({
    app: plugin.app,
    items: buildPublishGroupPickerItems({ groups, publishedToWeb, webEnabled }),
    onChoose: async (item: PublishGroupSuggestItem) => {
      try {
        if (isPublishToWebItem(item)) {
          await publishToWebWithNotice({ plugin, file });
          return;
        }
        if (isPublishToAllItem(item)) {
          await publishToAllGroupsWithNotice({ plugin, file });
          return;
        }
        if (item.isPublished) {
          return;
        }
        await publishToSelectedGroupWithNotice({
          plugin,
          file,
          groupId: item.id,
        });
      } catch (error) {
        notifyPublishError(error);
      }
    },
  }).open();
};
