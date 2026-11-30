import {
  getPersonalSettings,
  setPersonalSettingAsync,
} from "~/components/settings/utils/accessors";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";
import type { PersonalSection } from "~/components/settings/utils/zodSchema";
import { createBlock } from "roamjs-components/writes";
import deleteBlock from "roamjs-components/writes/deleteBlock";
import discourseConfigRef, { notify } from "./discourseConfigRef";
import {
  getLeftSidebarSettings,
  mergePersonalSectionsWithAccessor,
  type LeftSidebarPersonalSectionConfig,
  type PersonalSectionChild,
} from "./getLeftSidebarSettings";
import refreshConfigTree from "./refreshConfigTree";

const sectionToBlockProps = (
  section: LeftSidebarPersonalSectionConfig,
): PersonalSection => ({
  name: section.text,
  Children: (section.children ?? []).map((child) => ({
    uid: child.text,
    Alias: child.alias?.value ?? "",
  })),
  Settings: {
    "Truncate-result?": section.settings?.truncateResult?.value ?? 75,
    Folded: section.settings?.folded?.value ?? false,
    Alias: section.settings?.alias?.value ?? "",
    "Result-limit": section.settings?.resultLimit?.value ?? 10,
  },
});

export const sectionsToBlockProps = (
  sections: LeftSidebarPersonalSectionConfig[],
): PersonalSection[] => sections.map(sectionToBlockProps);

let pendingFavoritesWrite = Promise.resolve();

const updatePersonalFavorites = (
  sectionUid: string,
  update: (
    section: LeftSidebarPersonalSectionConfig & { childrenUid: string },
    savedSection: PersonalSection,
  ) => Promise<PersonalSection["Children"]>,
): Promise<LeftSidebarPersonalSectionConfig[] | undefined> => {
  // The properties write replaces the full personal sidebar list, even for one section.
  const operation = pendingFavoritesWrite.then(async () => {
    refreshConfigTree();
    const { sections } = getLeftSidebarSettings(
      discourseConfigRef.tree,
    ).personal;
    const section = sections.find((s) => s.uid === sectionUid);
    if (!section?.childrenUid) return;

    const savedSections = getPersonalSettings()[PERSONAL_KEYS.leftSidebar];
    const savedIndex = savedSections.findIndex((s) => s.name === section.text);
    const savedSection = savedSections[savedIndex] ?? {
      ...sectionToBlockProps(section),
      Children: [],
    };
    const children = await update(
      { ...section, childrenUid: section.childrenUid },
      savedSection,
    );
    const updatedSections = [...savedSections];
    updatedSections[savedIndex === -1 ? updatedSections.length : savedIndex] = {
      ...savedSection,
      Children: children,
    };

    refreshConfigTree();
    await setPersonalSettingAsync([PERSONAL_KEYS.leftSidebar], updatedSections);
    notify();
    return mergePersonalSectionsWithAccessor(
      getLeftSidebarSettings(discourseConfigRef.tree).personal.sections,
      updatedSections,
    );
  });
  pendingFavoritesWrite = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
};

export const addPersonalFavorite = (
  sectionUid: string,
  target: string,
): Promise<LeftSidebarPersonalSectionConfig[] | undefined> =>
  updatePersonalFavorites(sectionUid, async (section, savedSection) => {
    if (!section.children?.some((child) => child.text === target)) {
      await createBlock({
        parentUid: section.childrenUid,
        order: "last",
        node: { text: target },
      });
    }
    return savedSection.Children.some((child) => child.uid === target)
      ? savedSection.Children
      : [...savedSection.Children, { uid: target, Alias: "" }];
  });

export const removePersonalFavorite = (
  section: LeftSidebarPersonalSectionConfig,
  child: PersonalSectionChild,
): Promise<LeftSidebarPersonalSectionConfig[] | undefined> =>
  updatePersonalFavorites(section.uid, async (legacySection, savedSection) => {
    const legacyChildren = legacySection.children ?? [];
    if (legacyChildren.some((entry) => entry.uid === child.uid)) {
      const [merged] = mergePersonalSectionsWithAccessor(
        [legacySection],
        [savedSection],
      );
      const index = merged?.children?.findIndex(
        (entry) => entry.uid === child.uid,
      );
      await deleteBlock(child.uid);
      return savedSection.Children.filter((_, i) => i !== index);
    }

    // If the legacy deletion already succeeded, retry only while an extra saved copy remains.
    const indices = savedSection.Children.flatMap((entry, i) =>
      entry.uid === child.text ? [i] : [],
    );
    const legacyCount = legacyChildren.filter(
      (entry) => entry.text === child.text,
    ).length;
    if (indices.length <= legacyCount) return savedSection.Children;

    const siblings = section.children ?? [];
    const occurrence = siblings
      .slice(0, siblings.indexOf(child))
      .filter((entry) => entry.text === child.text).length;
    return savedSection.Children.filter((_, i) => i !== indices[occurrence]);
  });
