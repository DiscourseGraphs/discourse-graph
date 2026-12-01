import { RoamBasicNode } from "roamjs-components/types";
import { BLOCK_REF_REGEX } from "roamjs-components/dom/constants";
import extractRef from "roamjs-components/util/extractRef";
import getTextByBlockUid from "roamjs-components/queries/getTextByBlockUid";
import {
  BooleanSetting,
  getUidAndBooleanSetting,
  IntSetting,
  getUidAndIntSetting,
  StringSetting,
  getUidAndStringSetting,
} from "./getExportSettings";
import { getSubTree } from "roamjs-components/util";
import type {
  LeftSidebarGlobalSettings,
  PersonalSection,
} from "~/components/settings/utils/zodSchema";

type LeftSidebarPersonalSectionSettings = {
  uid: string;
  truncateResult: IntSetting;
  folded: BooleanSetting;
  alias?: StringSetting;
  resultLimit?: IntSetting;
};

const BLOCK_REF_FULL_MATCH = new RegExp(`^${BLOCK_REF_REGEX.source}$`);
export const QUERY_BLOCK_MARKER = /\{\{query block(?::[^}]*)?\}\}/;

const getPersonalSectionAlias = ({
  tree,
  text,
}: {
  tree: RoamBasicNode[];
  text: string;
}): StringSetting => {
  const node = tree.find((node) => node.text === text);
  const valueChild = node?.children?.[0];
  return {
    uid: node?.uid,
    value: valueChild?.text ?? "",
  };
};

export const isQueryBlockRef = (text: string): boolean => {
  if (!BLOCK_REF_FULL_MATCH.test(text)) return false;
  const blockText = getTextByBlockUid(extractRef(text));
  if (!blockText) return false;
  if (blockText.includes(":SmartBlock:")) return false;
  return QUERY_BLOCK_MARKER.test(blockText);
};

export type PersonalSectionChild = RoamBasicNode & {
  alias: StringSetting;
};

export type LeftSidebarPersonalSectionConfig = {
  uid: string;
  text: string;
  settings?: LeftSidebarPersonalSectionSettings;
  children?: PersonalSectionChild[];
  childrenUid?: string;
};

export type LeftSidebarGlobalSectionConfig = {
  uid: string;
  children: RoamBasicNode[];
  childrenUid: string;
};

export type LeftSidebarConfig = {
  uid: string;
  favoritesMigrated: BooleanSetting;
  global: LeftSidebarGlobalSectionConfig;
  globalSectionFolded: BooleanSetting;
  personal: {
    uid: string;
    sections: LeftSidebarPersonalSectionConfig[];
  };
};

export const getGlobalSectionFoldedMarkerText = (userUid: string): string =>
  `${userUid}/Global-Section-Folded`;

export const getLeftSidebarGlobalSectionConfig = (
  leftSidebarChildren: RoamBasicNode[],
): LeftSidebarGlobalSectionConfig => {
  const globalSectionNode = getSubTree({
    tree: leftSidebarChildren,
    key: "Global-Section",
  });
  const globalChildren = globalSectionNode?.children || [];

  const childrenNode = getSubTree({
    tree: globalChildren,
    key: "Children",
  });

  return {
    uid: globalSectionNode?.uid || "",
    children: childrenNode?.children || [],
    childrenUid: childrenNode?.uid || "",
  };
};

const getPersonalSectionSettings = (
  settingsNode: RoamBasicNode,
): LeftSidebarPersonalSectionSettings => {
  const settingsTree = settingsNode?.children || [];

  const truncateResultSetting = getUidAndIntSetting({
    tree: settingsTree,
    text: "Truncate-result?",
  });

  if (truncateResultSetting.value === 0) {
    truncateResultSetting.value = 75;
  }
  const foldedSetting = getUidAndBooleanSetting({
    tree: settingsTree,
    text: "Folded",
  });

  const aliasSetting = getPersonalSectionAlias({
    tree: settingsTree,
    text: "Alias",
  });

  const resultLimitSetting = getUidAndIntSetting({
    tree: settingsTree,
    text: "Result-limit",
    defaultValue: 10,
  });

  return {
    uid: settingsNode.uid,
    truncateResult: truncateResultSetting,
    folded: foldedSetting,
    alias: aliasSetting,
    resultLimit: resultLimitSetting,
  };
};

export const getLeftSidebarPersonalSectionConfig = (
  leftSidebarChildren: RoamBasicNode[],
  userUid?: string,
): { uid: string; sections: LeftSidebarPersonalSectionConfig[] } => {
  const targetUserUid = userUid ?? window.roamAlphaAPI.user.uid();

  const personalLeftSidebarNode = getSubTree({
    tree: leftSidebarChildren,
    key: targetUserUid + "/Personal-Section",
  });

  if (personalLeftSidebarNode.uid === "") {
    return {
      uid: "",
      sections: [],
    };
  }

  const sections = (personalLeftSidebarNode?.children || []).map(
    (sectionNode): LeftSidebarPersonalSectionConfig => {
      const settingsNode = sectionNode.children?.find(
        (child) => child.text === "Settings",
      );
      const childrenNode = sectionNode.children?.find(
        (child) => child.text === "Children",
      );
      return {
        uid: sectionNode.uid,
        text: sectionNode.text,
        settings: settingsNode
          ? getPersonalSectionSettings(settingsNode)
          : undefined,
        children: (childrenNode?.children || []).map((child) => ({
          ...child,
          alias: getUidAndStringSetting({
            tree: child.children || [],
            text: "Alias",
          }),
        })),
        childrenUid: childrenNode?.uid || "",
      };
    },
  );

  return {
    uid: personalLeftSidebarNode.uid,
    sections,
  };
};
export const mergeGlobalSectionWithAccessor = (
  config: LeftSidebarGlobalSectionConfig,
  globalValues: LeftSidebarGlobalSettings | undefined,
): LeftSidebarGlobalSectionConfig => {
  const legacyChildByPageUid = new Map(config.children.map((c) => [c.text, c]));
  const children: RoamBasicNode[] = (globalValues?.Children ?? []).map(
    (targetPageUid) => {
      const legacyChild = legacyChildByPageUid.get(targetPageUid);
      return {
        uid: legacyChild?.uid ?? "",
        text: targetPageUid,
        children: legacyChild?.children ?? [],
      };
    },
  );

  return {
    uid: config.uid,
    childrenUid: config.childrenUid,
    children,
  };
};

export const withPersonalSectionUids = (
  sections: LeftSidebarPersonalSectionConfig[],
  savedSections: PersonalSection[],
): PersonalSection[] => {
  const claimed = new Set(savedSections.map((section) => section.uid));
  const unclaimedByName = new Map<string, string[]>();
  for (const section of sections) {
    if (claimed.has(section.uid)) continue;
    const matches = unclaimedByName.get(section.text) ?? [];
    matches.push(section.uid);
    unclaimedByName.set(section.text, matches);
  }

  // Older properties store only names. Match each occurrence to one legacy section.
  return savedSections.map((saved) => {
    if (saved.uid) return saved;
    const uid = unclaimedByName.get(saved.name)?.shift();
    return uid ? { ...saved, uid } : saved;
  });
};

export const personalSectionToBlockProps = (
  section: LeftSidebarPersonalSectionConfig,
): PersonalSection => ({
  uid: section.uid,
  name: section.text,
  Children: (section.children ?? []).map((child) => ({
    uid: child.text,
    rowUid: child.uid,
    Alias: child.alias?.value ?? "",
  })),
  Settings: {
    "Truncate-result?": section.settings?.truncateResult.value ?? 75,
    Folded: section.settings?.folded.value ?? false,
    Alias: section.settings?.alias?.value ?? "",
    "Result-limit": section.settings?.resultLimit?.value ?? 0,
  },
});

export const withPersonalChildUids = (
  section: LeftSidebarPersonalSectionConfig | undefined,
  saved: PersonalSection,
): PersonalSection => {
  const claimed = new Set(saved.Children.map((child) => child.rowUid));
  const rowsByTarget = new Map<string, PersonalSectionChild[]>();
  for (const row of section?.children ?? []) {
    if (claimed.has(row.uid)) continue;
    const matches = rowsByTarget.get(row.text) ?? [];
    matches.push(row);
    rowsByTarget.set(row.text, matches);
  }
  // Reserve exact alias matches before pairing older entries by occurrence.
  const exactMatches = saved.Children.map((child) => {
    if (child.rowUid) return;
    const rows = rowsByTarget.get(child.uid);
    const index =
      rows?.findIndex((row) => {
        const alias = row.children.find((node) => node.text === "Alias");
        return (
          (alias ? (alias.children[0]?.text ?? "") : row.alias.value) ===
          child.Alias
        );
      }) ?? -1;
    return index === -1 ? undefined : rows?.splice(index, 1)[0];
  });
  const children = saved.Children.map((child, i) => {
    if (child.rowUid) return child;
    const rowUid = (exactMatches[i] ?? rowsByTarget.get(child.uid)?.shift())
      ?.uid;
    return rowUid ? { ...child, rowUid } : child;
  });
  return children.some((child, i) => child !== saved.Children[i])
    ? { ...saved, Children: children }
    : saved;
};

export const mergePersonalSectionsWithAccessor = (
  sections: LeftSidebarPersonalSectionConfig[],
  personalValues: PersonalSection[] | undefined,
): LeftSidebarPersonalSectionConfig[] => {
  const legacyByUid = new Map(sections.map((s) => [s.uid, s]));
  return withPersonalSectionUids(sections, personalValues ?? []).map((snap) => {
    const legacy = snap.uid ? legacyByUid.get(snap.uid) : undefined;
    const legacyChildren = new Map(
      legacy?.children?.map((child) => [child.uid, child]),
    );
    const children = withPersonalChildUids(legacy, snap).Children;
    return {
      uid: snap.uid ?? "",
      text: snap.name,
      settings: {
        uid: legacy?.settings?.uid ?? "",
        truncateResult: {
          uid: legacy?.settings?.truncateResult.uid ?? "",
          value: snap.Settings["Truncate-result?"],
        },
        folded: {
          uid: legacy?.settings?.folded.uid ?? "",
          value: snap.Settings.Folded,
        },
        alias: {
          uid: legacy?.settings?.alias?.uid,
          value: snap.Settings.Alias,
        },
        resultLimit: {
          uid: legacy?.settings?.resultLimit?.uid,
          value: snap.Settings["Result-limit"],
        },
      },
      children: children.map((saved) => {
        const legacyChild = saved.rowUid
          ? legacyChildren.get(saved.rowUid)
          : undefined;
        return {
          uid: saved.rowUid ?? "",
          text: saved.uid,
          children: legacyChild?.children ?? [],
          alias: { uid: legacyChild?.alias.uid, value: saved.Alias },
        };
      }),
      childrenUid: legacy?.childrenUid,
    };
  });
};

export const getLeftSidebarSettings = (
  globalTree: RoamBasicNode[],
): LeftSidebarConfig => {
  const leftSidebarNode = globalTree.find(
    (node) => node.text === "Left Sidebar",
  );
  const leftSidebarUid = leftSidebarNode?.uid || "";
  const leftSidebarChildren = leftSidebarNode?.children || [];
  const global = getLeftSidebarGlobalSectionConfig(leftSidebarChildren);
  const personal = getLeftSidebarPersonalSectionConfig(leftSidebarChildren);
  const favoritesMigrated = getUidAndBooleanSetting({
    tree: leftSidebarChildren,
    text: "Favorites Migrated",
  });
  const currentUserUid = window.roamAlphaAPI.user.uid();
  const globalSectionFolded: BooleanSetting = currentUserUid
    ? getUidAndBooleanSetting({
        tree: leftSidebarChildren,
        text: getGlobalSectionFoldedMarkerText(currentUserUid),
      })
    : { uid: undefined, value: false };
  return {
    uid: leftSidebarUid,
    favoritesMigrated,
    global,
    globalSectionFolded,
    personal,
  };
};
