import {
  bulkReadSettings,
  isPersonalSettingsStoreReady,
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
  mergePersonalSectionsWithAccessor,
  personalSectionToBlockProps,
  type LeftSidebarConfig,
  type LeftSidebarPersonalSectionConfig,
  type PersonalSectionChild,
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

let pendingEdit = Promise.resolve();

const readLegacySidebar = (): LegacySidebar => {
  refreshConfigTree();
  return getLeftSidebarSettings(discourseConfigRef.tree).personal;
};

const editPersonalSidebar = (
  edit: (legacy: LegacySidebar) => Promise<UpdateSections | undefined>,
  bindBeforeEdit = false,
): Promise<boolean> => {
  const operation = pendingEdit.then(async () => {
    let legacy = readLegacySidebar();
    if (bindBeforeEdit) {
      const saved = readSavedSections(legacy);
      const bound = withPersonalSectionUids(legacy.sections, saved);
      // A rename, removal, or move can make name-only entries ambiguous on retry.
      if (bound.some((section, index) => section !== saved[index])) {
        await setPersonalSettingAsync([PERSONAL_KEYS.leftSidebar], bound);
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
    await setPersonalSettingAsync([PERSONAL_KEYS.leftSidebar], saved);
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
  ) => Promise<UpdateSection | undefined>,
  bindBeforeEdit = false,
): Promise<boolean> =>
  editPersonalSidebar(async ({ sections }) => {
    const section = sections.find((entry) => entry.uid === uid);
    if (!section) return;
    const update = await edit(section);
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
    if (
      !legacy.uid ||
      readSavedSections(legacy).some((entry) => entry.name === name)
    )
      return;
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

export const removePersonalSection = (uid: string): Promise<boolean> =>
  editPersonalSidebar(async ({ sections }) => {
    if (!uid) return;
    // A saved UID may still point to a block someone moved out of this sidebar.
    if (sections.some((section) => section.uid === uid)) await deleteBlock(uid);
    return (saved) => saved.filter((section) => section.uid !== uid);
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

const getSavedChildIndex = (
  section: LeftSidebarPersonalSectionConfig,
  saved: PersonalSection,
  uid: string,
): number =>
  mergePersonalSectionsWithAccessor([section], [saved])[0]?.children?.findIndex(
    (child) => child.uid === uid,
  ) ?? -1;

export const savePersonalFavoriteAlias = ({
  sectionUid,
  childUid,
  value,
}: {
  sectionUid: string;
  childUid: string;
  value: string;
}): Promise<boolean> =>
  editPersonalSection(sectionUid, async (section) => {
    if (!childUid || !section.children?.some((child) => child.uid === childUid))
      return;
    await writeSetting({ parentUid: childUid, key: "Alias", value });
    return (saved) => {
      const index = getSavedChildIndex(section, saved, childUid);
      return {
        ...saved,
        Children: saved.Children.map((child, i) =>
          i === index ? { ...child, Alias: value } : child,
        ),
      };
    };
  });

export const addPersonalFavorite = ({
  sectionUid,
  target,
  allowDuplicate = false,
}: {
  sectionUid: string;
  target: string;
  allowDuplicate?: boolean;
}): Promise<boolean> =>
  editPersonalSection(sectionUid, async (section) => {
    if (!section.childrenUid) return;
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
    return (saved) =>
      !allowDuplicate && saved.Children.some((child) => child.uid === target)
        ? saved
        : {
            ...saved,
            Children: [...saved.Children, { uid: target, Alias: "" }],
          };
  });

export const removePersonalFavorite = ({
  section,
  child,
}: {
  section: LeftSidebarPersonalSectionConfig;
  child: PersonalSectionChild;
}): Promise<boolean> =>
  editPersonalSection(section.uid, async (legacy) => {
    const children = legacy.children ?? [];
    const exists = children.some((entry) => entry.uid === child.uid);
    if (exists) await deleteBlock(child.uid);
    return (saved) => {
      // A retry can repair properties after the legacy deletion already succeeded.
      const siblings = section.children ?? [];
      const occurrence = siblings
        .slice(0, siblings.indexOf(child))
        .filter((entry) => entry.text === child.text).length;
      const indices = saved.Children.flatMap((entry, i) =>
        entry.uid === child.text ? [i] : [],
      );
      const index = exists
        ? getSavedChildIndex(legacy, saved, child.uid)
        : indices.length >
            children.filter((entry) => entry.text === child.text).length
          ? indices[occurrence]
          : -1;
      return {
        ...saved,
        Children: saved.Children.filter((_, i) => i !== index),
      };
    };
  });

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
        const [merged] = mergePersonalSectionsWithAccessor([section], [entry]);
        const placement = getMove(merged?.children ?? [], move);
        return placement
          ? { ...entry, Children: arrayMove(entry.Children, ...placement) }
          : entry;
      });
    };
  }, !sectionUid);
