import {
  bulkReadSettings,
  isPersonalSettingsStoreReady,
  readStoredPersonalSidebar,
  setPersonalSettingAsync,
} from "~/components/settings/utils/accessors";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";
import {
  PersonalSectionSchema,
  type PersonalSection,
} from "~/components/settings/utils/zodSchema";
import { arrayMove } from "@dnd-kit/sortable";
import getBasicTreeByParentUid from "roamjs-components/queries/getBasicTreeByParentUid";
import {
  createBlock,
  deleteBlock,
  updateBlock,
} from "roamjs-components/writes";
import discourseConfigRef, { notify } from "./discourseConfigRef";
import {
  getLeftSidebarSettings,
  isQueryBlockRef,
  personalSectionToBlockProps,
  type LeftSidebarConfig,
  type LeftSidebarPersonalSectionConfig,
  type PersonalSectionChild,
  withPersonalChildUids,
  withPersonalSectionUids,
} from "./getLeftSidebarSettings";
import { moveRoamBlockToIndex } from "./moveRoamBlock";
import refreshConfigTree from "./refreshConfigTree";

type LegacySidebar = LeftSidebarConfig["personal"];
type UpdateSections = (sections: PersonalSection[]) => PersonalSection[];

const readSavedSections = (legacy: LegacySidebar): PersonalSection[] => {
  const { featureFlags, personalSettings } = bulkReadSettings();
  return isPersonalSettingsStoreReady(featureFlags)
    ? personalSettings[PERSONAL_KEYS.leftSidebar]
    : legacy.sections.map(personalSectionToBlockProps);
};

const saveSections = async (sections: PersonalSection[]): Promise<void> => {
  if (!(await setPersonalSettingAsync([PERSONAL_KEYS.leftSidebar], sections))) {
    throw new Error("Personal sidebar settings could not be saved");
  }
};

let pendingEdit = Promise.resolve();

const readLegacySidebar = (): LegacySidebar => {
  refreshConfigTree();
  return getLeftSidebarSettings(discourseConfigRef.tree).personal;
};

const editPersonalSidebar = (
  edit: (legacy: LegacySidebar) => Promise<UpdateSections | undefined>,
  bindBeforeEdit: boolean | string = false,
): Promise<boolean> => {
  const operation = pendingEdit.then(async () => {
    let legacy = readLegacySidebar();
    if (bindBeforeEdit) {
      const saved = readSavedSections(legacy);
      const bound = withPersonalSectionUids(legacy.sections, saved).map(
        (section) =>
          section.uid === bindBeforeEdit
            ? withPersonalChildUids(
                legacy.sections.find((row) => row.uid === section.uid),
                section,
              )
            : section,
      );
      // Persist row identities before changing the order or removing a legacy row.
      if (bound.some((section, index) => section !== saved[index])) {
        await saveSections(bound);
        legacy = readLegacySidebar();
      }
    }
    const update = await edit(legacy);
    if (!update) return false;

    // Rebase on current properties. Legacy fallback must use the pre-edit rows.
    const saved = update(
      withPersonalSectionUids(legacy.sections, readSavedSections(legacy)),
    );
    refreshConfigTree();
    await saveSections(saved);
    notify();
    return true;
  });
  pendingEdit = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
};

type UpdateSection = (saved: PersonalSection) => PersonalSection;

const editPersonalSection = (
  uid: string,
  edit: (
    section: LeftSidebarPersonalSectionConfig,
    legacy: LegacySidebar,
  ) => Promise<UpdateSection | undefined>,
  bindBeforeEdit: boolean | string = false,
): Promise<boolean> =>
  editPersonalSidebar(async (legacy) => {
    const section = legacy.sections.find((entry) => entry.uid === uid);
    if (!section) return;
    const update = await edit(section, legacy);
    if (!update) return;
    return (saved) => {
      const index = saved.findIndex((entry) => entry.uid === uid);
      if (index === -1)
        return [...saved, update(personalSectionToBlockProps(section))];
      return saved.map((entry, i) => (i === index ? update(entry) : entry));
    };
  }, bindBeforeEdit);

export const addPersonalSection = (name: string): Promise<boolean> =>
  editPersonalSidebar(async (legacy) => {
    const stored = withPersonalSectionUids(
      legacy.sections,
      readStoredPersonalSidebar(),
    );
    if (!legacy.uid || stored.some((section) => section.name === name)) return;
    const claimed = new Set(stored.map((section) => section.uid));
    const existing = legacy.sections.find(
      (section) => section.text === name && !claimed.has(section.uid),
    );
    if (existing)
      return (saved) =>
        saved.some((section) => section.uid === existing.uid)
          ? saved
          : [...saved, personalSectionToBlockProps(existing)];

    const children = isQueryBlockRef(name)
      ? [
          {
            text: "Settings",
            children: [
              { text: "Alias" },
              { text: "Truncate-result?", children: [{ text: "75" }] },
              { text: "Result-limit", children: [{ text: "10" }] },
            ],
          },
        ]
      : [];
    const uid = await createBlock({
      parentUid: legacy.uid,
      order: "last",
      node: { text: name, children },
    });
    const section = PersonalSectionSchema.parse({ uid, name });
    return (saved) => [...saved, section];
  });

export const removePersonalSection = (
  { uid, text }: Pick<LeftSidebarPersonalSectionConfig, "uid" | "text">,
  orphanIndex = 0,
): Promise<boolean> =>
  editPersonalSidebar(async ({ sections }) => {
    // A saved UID may still point to a block someone moved out of this sidebar.
    if (uid && sections.some((section) => section.uid === uid))
      await deleteBlock(uid);
    return (saved) => {
      if (uid) return saved.filter((section) => section.uid !== uid);
      const index = saved.flatMap((section, i) =>
        !section.uid && section.name === text ? [i] : [],
      )[orphanIndex];
      return saved.filter((_, i) => i !== index);
    };
  }, true);

export const enablePersonalSectionChildren = (uid: string): Promise<boolean> =>
  editPersonalSection(uid, async (section) => {
    if (!section.settings?.uid) {
      await createBlock({
        parentUid: uid,
        node: {
          text: "Settings",
          children: [{ text: "Truncate-result?", children: [{ text: "75" }] }],
        },
      });
    }
    if (!section.childrenUid) {
      await createBlock({
        parentUid: uid,
        order: 1,
        node: { text: "Children" },
      });
    }
    return (saved) => saved;
  });

export const renamePersonalSection = (
  uid: string,
  name: string,
): Promise<boolean> =>
  editPersonalSection(
    uid,
    async () => {
      await updateBlock({ uid, text: name });
      return (saved) => ({ ...saved, name });
    },
    true,
  );

const writeSetting = async ({
  parentUid,
  key,
  value,
  order = 0,
}: {
  parentUid: string;
  key: string;
  value: string;
  order?: number;
}): Promise<void> => {
  const setting = getBasicTreeByParentUid(parentUid).find(
    (node) => node.text === key,
  );
  const valueUid = setting?.children[0]?.uid;
  if (valueUid) {
    await updateBlock({ uid: valueUid, text: value });
  } else if (setting) {
    await createBlock({ parentUid: setting.uid, node: { text: value } });
  } else {
    await createBlock({
      parentUid,
      order,
      node: { text: key, children: [{ text: value }] },
    });
  }
};

export const savePersonalSectionSetting = <
  K extends keyof PersonalSection["Settings"],
>(
  uid: string,
  { key, value }: { key: K; value: PersonalSection["Settings"][K] },
): Promise<boolean> =>
  editPersonalSection(uid, async (section) => {
    const parentUid =
      section.settings?.uid ||
      (await createBlock({
        parentUid: uid,
        node: { text: "Settings" },
      }));
    if (key === "Folded") {
      const markers = getBasicTreeByParentUid(parentUid).filter(
        (node) => node.text === key,
      );
      if (value && markers.length === 0) {
        await createBlock({ parentUid, node: { text: key } });
      } else if (!value) {
        await Promise.all(markers.map((node) => deleteBlock(node.uid)));
      }
    } else {
      const order = ["Alias", "Truncate-result?", "Result-limit"].indexOf(key);
      await writeSetting({ parentUid, key, value: String(value), order });
    }
    return (saved) => ({
      ...saved,
      Settings: { ...saved.Settings, [key]: value },
    });
  });

export const savePersonalFavoriteAlias = ({
  sectionUid,
  childUid,
  value,
}: {
  sectionUid: string;
  childUid: string;
  value: string;
}): Promise<boolean> =>
  editPersonalSection(
    sectionUid,
    async (section) => {
      if (
        !childUid ||
        !section.children?.some((child) => child.uid === childUid)
      )
        return;
      await writeSetting({ parentUid: childUid, key: "Alias", value });
      return (saved) => ({
        ...saved,
        Children: saved.Children.map((child) =>
          child.rowUid === childUid ? { ...child, Alias: value } : child,
        ),
      });
    },
    sectionUid,
  );

export const addPersonalFavorite = ({
  sectionUid,
  target,
  allowDuplicate = false,
}: {
  sectionUid: string;
  target: string;
  allowDuplicate?: boolean;
}): Promise<boolean> =>
  editPersonalSection(sectionUid, async (section, legacy) => {
    if (!section.childrenUid) return;
    const savedSection = withPersonalSectionUids(
      legacy.sections,
      readStoredPersonalSidebar(),
    ).find((entry) => entry.uid === sectionUid);
    if (
      !savedSection &&
      !isPersonalSettingsStoreReady(bulkReadSettings().featureFlags)
    ) {
      // Record existing rows before the first legacy-mode add so a retry can
      // distinguish the new row from favorites already visible in settings.
      await saveSections(legacy.sections.map(personalSectionToBlockProps));
    }
    const saved = withPersonalChildUids(
      section,
      savedSection ?? personalSectionToBlockProps(section),
    );
    const legacyMatches =
      section.children?.filter((row) => row.text === target) ?? [];
    // A legacy-only row can be left by a failed properties write. Finish it before
    // creating another row, even from the settings control that allows duplicates.
    const reusable = legacyMatches.find(
      (row) => !saved.Children.some((child) => child.rowUid === row.uid),
    );
    const committed = !allowDuplicate
      ? legacyMatches.find((row) =>
          saved.Children.some((child) => child.rowUid === row.uid),
        )
      : undefined;
    const rowUid =
      committed?.uid ??
      reusable?.uid ??
      (await createBlock({
        parentUid: section.childrenUid,
        order: "last",
        node: { text: target },
      }));
    return (current) => {
      const { Children } = withPersonalChildUids(section, current);
      if (Children.some((child) => child.rowUid === rowUid)) return current;
      const missing =
        !allowDuplicate &&
        Children.find(
          (child) =>
            child.uid === target &&
            !legacyMatches.some((row) => row.uid === child.rowUid),
        );
      return {
        ...current,
        Children: missing
          ? Children.map((child) =>
              child === missing ? { ...child, rowUid } : child,
            )
          : [...Children, { uid: target, rowUid, Alias: "" }],
      };
    };
  });

export const removePersonalFavorite = ({
  section,
  child,
}: {
  section: LeftSidebarPersonalSectionConfig;
  child: PersonalSectionChild;
}): Promise<boolean> =>
  editPersonalSection(
    section.uid,
    async (legacy) => {
      if (
        child.uid &&
        legacy.children?.some((entry) => entry.uid === child.uid)
      ) {
        await deleteBlock(child.uid);
      }
      return (saved) => {
        if (child.uid) {
          return {
            ...saved,
            Children: saved.Children.filter(
              (entry) => entry.rowUid !== child.uid,
            ),
          };
        }
        const siblings = section.children ?? [];
        const occurrence = siblings
          .slice(0, siblings.indexOf(child))
          .filter((entry) => !entry.uid && entry.text === child.text).length;
        const index = saved.Children.flatMap((entry, i) =>
          !entry.rowUid && entry.uid === child.text ? [i] : [],
        )[occurrence];
        return {
          ...saved,
          Children: saved.Children.filter((_, i) => i !== index),
        };
      };
    },
    section.uid,
  );

type SidebarMove = { movedUid: string; overUid: string; after: boolean };

const getMove = (
  rows: { uid?: string }[],
  { movedUid, overUid, after }: SidebarMove,
): [number, number] | undefined => {
  const from = rows.findIndex((row) => row.uid === movedUid);
  const over = rows.findIndex((row) => row.uid === overUid);
  if (from < 0 || over < 0 || from === over) return;
  const to = over + Number(after) - Number(from < over);
  return [from, to];
};

export const reorderPersonalSidebar = ({
  sectionUid,
  ...move
}: SidebarMove & { sectionUid?: string }): Promise<boolean> =>
  editPersonalSidebar(async ({ uid, sections }) => {
    const section = sections.find((entry) => entry.uid === sectionUid);
    const parentUid = sectionUid ? section?.childrenUid : uid;
    const rows = sectionUid ? section?.children : sections;
    const legacyMove = rows && getMove(rows, move);
    if (!parentUid || !legacyMove) return;
    const [sourceIndex, destIndex] = legacyMove;
    if (sourceIndex !== destIndex) {
      await moveRoamBlockToIndex({
        blockUid: move.movedUid,
        parentUid,
        sourceIndex,
        destIndex,
      });
    }
    return (saved) => {
      if (!section) {
        const placement = getMove(saved, move);
        return placement ? arrayMove(saved, ...placement) : saved;
      }
      return saved.map((entry) => {
        if (entry.uid !== section.uid) return entry;
        const placement = getMove(
          entry.Children.map((child) => ({ uid: child.rowUid })),
          move,
        );
        return placement
          ? { ...entry, Children: arrayMove(entry.Children, ...placement) }
          : entry;
      });
    };
  }, sectionUid ?? true);
