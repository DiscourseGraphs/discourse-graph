import { setPersonalSettingAsync } from "~/components/settings/utils/accessors";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";
import type { PersonalSection } from "~/components/settings/utils/zodSchema";
import discourseConfigRef, { notify } from "./discourseConfigRef";
import {
  getLeftSidebarSettings,
  type LeftSidebarPersonalSectionConfig,
} from "./getLeftSidebarSettings";
import refreshConfigTree from "./refreshConfigTree";

export const sectionsToBlockProps = (
  sections: LeftSidebarPersonalSectionConfig[],
): PersonalSection[] =>
  sections.map((s) => ({
    name: s.text,
    Children: (s.children || []).map((c) => ({
      uid: c.text,
      Alias: c.alias?.value || "",
    })),
    Settings: {
      "Truncate-result?": s.settings?.truncateResult?.value ?? 75,
      Folded: s.settings?.folded?.value ?? false,
      Alias: s.settings?.alias?.value ?? "",
      "Result-limit": s.settings?.resultLimit?.value ?? 10,
    },
  }));

let pendingFavoritesWrite = Promise.resolve();

export const updatePersonalFavorites = (
  sectionUid: string,
  update: (
    section: LeftSidebarPersonalSectionConfig,
    childrenUid: string,
  ) => Promise<void>,
): Promise<LeftSidebarPersonalSectionConfig[] | undefined> => {
  // The properties write replaces the full personal sidebar list, even for one section.
  const operation = pendingFavoritesWrite.then(async () => {
    refreshConfigTree();
    const { sections } = getLeftSidebarSettings(
      discourseConfigRef.tree,
    ).personal;
    const section = sections.find((s) => s.uid === sectionUid);
    if (!section?.childrenUid) return;

    await update(section, section.childrenUid);
    refreshConfigTree();
    const updatedSections = getLeftSidebarSettings(discourseConfigRef.tree)
      .personal.sections;
    await setPersonalSettingAsync(
      [PERSONAL_KEYS.leftSidebar],
      sectionsToBlockProps(updatedSections),
    );
    notify();
    return updatedSections;
  });
  pendingFavoritesWrite = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
};
