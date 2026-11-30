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
let pendingSidebarSave = Promise.resolve();

const queueSidebarSave = <T>(save: () => Promise<T>): Promise<T> => {
  const operation = pendingSidebarSave.then(save);
  pendingSidebarSave = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
};

export const savePersonalSidebar = (
  sections: PersonalSection[],
): Promise<void> =>
  queueSidebarSave(() =>
    setPersonalSettingAsync([PERSONAL_KEYS.leftSidebar], sections),
  );

export type ShowFavoriteEdit = (
  sections: LeftSidebarPersonalSectionConfig[],
) => void;

type UpdateSavedChildren = (
  savedSection: PersonalSection,
) => PersonalSection["Children"];

const updatePersonalFavorites = (
  sectionUid: string,
  {
    updateLegacy,
    showEdit,
  }: {
    updateLegacy: (
      section: LeftSidebarPersonalSectionConfig & { childrenUid: string },
    ) => Promise<UpdateSavedChildren>;
    showEdit?: ShowFavoriteEdit;
  },
): Promise<boolean> => {
  // The properties write replaces the full personal sidebar list, even for one section.
  const operation = pendingFavoritesWrite.then(async () => {
    refreshConfigTree();
    const { sections } = getLeftSidebarSettings(
      discourseConfigRef.tree,
    ).personal;
    const section = sections.find((s) => s.uid === sectionUid);
    if (!section?.childrenUid) return false;

    const updateSavedChildren = await updateLegacy({
      ...section,
      childrenUid: section.childrenUid,
    });
    return queueSidebarSave(async () => {
      // Read current properties after Roam's write, which can wait for a retry.
      // The legacy accessor still needs the pre-edit config tree for matching rows.
      const savedSections = getPersonalSettings()[PERSONAL_KEYS.leftSidebar];
      refreshConfigTree();
      const updatedLegacy = getLeftSidebarSettings(discourseConfigRef.tree)
        .personal.sections;
      const updatedSection = updatedLegacy.find((s) => s.uid === sectionUid);
      if (!updatedSection) return false;

      const savedIndex = savedSections.findIndex(
        (s) => s.name === updatedSection.text,
      );
      const savedSection = savedSections[savedIndex] ?? {
        ...sectionToBlockProps(updatedSection),
        Children: [],
      };
      const updatedSections = [...savedSections];
      updatedSections[savedIndex === -1 ? updatedSections.length : savedIndex] =
        {
          ...savedSection,
          Children: updateSavedChildren(savedSection),
        };

      // Reorder and settings edits need the pending list before they queue their writes.
      showEdit?.(
        mergePersonalSectionsWithAccessor(updatedLegacy, updatedSections),
      );
      await setPersonalSettingAsync(
        [PERSONAL_KEYS.leftSidebar],
        updatedSections,
      );
      notify();
      return true;
    });
  });
  pendingFavoritesWrite = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
};

export const addPersonalFavorite = ({
  sectionUid,
  target,
  allowDuplicate = false,
  showEdit,
}: {
  sectionUid: string;
  target: string;
  allowDuplicate?: boolean;
  showEdit?: ShowFavoriteEdit;
}): Promise<boolean> =>
  updatePersonalFavorites(sectionUid, {
    showEdit,
    updateLegacy: async (section) => {
      if (
        allowDuplicate ||
        !section.children?.some((child) => child.text === target)
      ) {
        await createBlock({
          parentUid: section.childrenUid,
          order: "last",
          node: { text: target },
        });
      }
      return (savedSection) =>
        !allowDuplicate &&
        savedSection.Children.some((child) => child.uid === target)
          ? savedSection.Children
          : [...savedSection.Children, { uid: target, Alias: "" }];
    },
  });

export const removePersonalFavorite = ({
  section,
  child,
  showEdit,
}: {
  section: LeftSidebarPersonalSectionConfig;
  child: PersonalSectionChild;
  showEdit: ShowFavoriteEdit;
}): Promise<boolean> =>
  updatePersonalFavorites(section.uid, {
    showEdit,
    updateLegacy: async (legacySection) => {
      const legacyChildren = legacySection.children ?? [];
      if (legacyChildren.some((entry) => entry.uid === child.uid)) {
        await deleteBlock(child.uid);
        return (savedSection) => {
          const [merged] = mergePersonalSectionsWithAccessor(
            [legacySection],
            [savedSection],
          );
          const index = merged?.children?.findIndex(
            (entry) => entry.uid === child.uid,
          );
          return savedSection.Children.filter((_, i) => i !== index);
        };
      }

      // If the legacy deletion already succeeded, retry only while an extra saved copy remains.
      const legacyCount = legacyChildren.filter(
        (entry) => entry.text === child.text,
      ).length;
      const siblings = section.children ?? [];
      const occurrence = siblings
        .slice(0, siblings.indexOf(child))
        .filter((entry) => entry.text === child.text).length;
      return (savedSection) => {
        const indices = savedSection.Children.flatMap((entry, i) =>
          entry.uid === child.text ? [i] : [],
        );
        if (indices.length <= legacyCount) return savedSection.Children;
        return savedSection.Children.filter(
          (_, i) => i !== indices[occurrence],
        );
      };
    },
  });
