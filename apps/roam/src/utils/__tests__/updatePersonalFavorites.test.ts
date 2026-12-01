import { arrayMove } from "@dnd-kit/sortable";
import { beforeEach, expect, it, vi } from "vitest";
import {
  PersonalSectionSchema,
  type PersonalSection,
} from "~/components/settings/utils/zodSchema";
import type { LeftSidebarPersonalSectionConfig } from "~/utils/getLeftSidebarSettings";
import {
  addPersonalFavorite,
  addPersonalSection,
  removePersonalSection,
  removePersonalFavorite,
  reorderPersonalSidebar,
  savePersonalFavoriteAlias,
} from "~/utils/updatePersonalFavorites";

const state = vi.hoisted(() => ({
  legacy: [] as LeftSidebarPersonalSectionConfig[],
  saved: [] as PersonalSection[],
  migrated: true,
  save: vi.fn(),
  deleteBlock: vi.fn(),
}));

vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: () => ({
    personalSettings: { "Left sidebar": state.saved },
  }),
  isPersonalSettingsStoreReady: () => state.migrated,
  readStoredPersonalSidebar: () => state.saved,
  setPersonalSettingAsync: state.save,
}));
vi.mock("~/utils/getExportSettings", () => ({}));
vi.mock("~/utils/getLeftSidebarSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/utils/getLeftSidebarSettings")>()),
  getLeftSidebarSettings: () => ({
    personal: { uid: "personal-root", sections: state.legacy },
  }),
}));
vi.mock("~/utils/refreshConfigTree", () => ({ default: () => undefined }));
vi.mock("~/utils/discourseConfigRef", () => ({
  default: { tree: [] },
  notify: () => undefined,
}));
vi.mock("~/utils/moveRoamBlock", () => ({
  moveRoamBlockToIndex: ({
    parentUid,
    sourceIndex,
    destIndex,
  }: {
    parentUid: string;
    sourceIndex: number;
    destIndex: number;
  }): Promise<void> => {
    state.legacy =
      parentUid === "personal-root"
        ? arrayMove(state.legacy, sourceIndex, destIndex)
        : state.legacy.map((section) =>
            section.childrenUid === parentUid
              ? {
                  ...section,
                  children: arrayMove(
                    section.children ?? [],
                    sourceIndex,
                    destIndex,
                  ),
                }
              : section,
          );
    return Promise.resolve();
  },
}));
vi.mock("roamjs-components/queries/getBasicTreeByParentUid", () => ({
  default: (uid: string) => [{ text: "Alias", children: [{ uid }] }],
}));
vi.mock("roamjs-components/writes", () => ({
  updateBlock: ({ uid, text }: { uid: string; text: string }) => {
    state.legacy = state.legacy.map((section) => ({
      ...section,
      children: section.children?.map((child) =>
        child.uid === uid ? { ...child, alias: { value: text } } : child,
      ),
    }));
    return Promise.resolve();
  },
  createBlock: ({
    parentUid,
    node,
  }: {
    parentUid: string;
    node: { text: string };
  }): Promise<string> => {
    if (parentUid === "personal-root") {
      state.legacy = [...state.legacy, { uid: "new-section", text: node.text }];
      return Promise.resolve("new-section");
    }
    const section = state.legacy.find(
      (entry) => entry.childrenUid === parentUid,
    );
    const children = section?.children;
    if (!children) throw new Error("Missing legacy children");
    const rowUid = `saved-row-${children.length}`;
    // A config refresh returns new rows and leaves earlier snapshots intact.
    state.legacy = state.legacy.map((entry) =>
      entry === section
        ? {
            ...entry,
            children: [
              ...children,
              {
                uid: rowUid,
                text: node.text,
                children: [],
                alias: { value: "" },
              },
            ],
          }
        : entry,
    );
    return Promise.resolve(rowUid);
  },
  deleteBlock: state.deleteBlock,
}));

const favorite = "((new-block))";

const saveSettings = (
  _keys: string[],
  settings: PersonalSection[],
): Promise<boolean> => {
  state.saved = settings;
  return Promise.resolve(true);
};

const failSecondWrite = (): void => {
  state.save
    .mockImplementationOnce(saveSettings)
    .mockRejectedValueOnce(new Error("Settings write failed"));
};

beforeEach(() => {
  state.migrated = true;
  state.legacy = ["reading", "projects"].map((uid) => ({
    uid,
    text: "Projects",
    childrenUid: `${uid}-children`,
    children: [],
  }));
  state.saved = state.legacy.map(({ text }) =>
    PersonalSectionSchema.parse({ name: text }),
  );
  state.save.mockReset();
  state.deleteBlock.mockReset();
  state.save.mockImplementation(saveSettings);
});

it("binds same-name sections individually when saving older settings without IDs", async () => {
  await addPersonalFavorite({ sectionUid: "projects", target: favorite });

  expect(
    state.legacy.map(({ children }) => children?.map(({ text }) => text)),
  ).toEqual([[], [favorite]]);
  expect(
    state.saved.map((section) => [
      section.uid,
      section.Children.map((entry) => entry.uid),
    ]),
  ).toEqual([
    ["reading", []],
    ["projects", [favorite]],
  ]);
});

it("adds and reorders sections without overwriting a pending context-menu add", async () => {
  let releaseSave = (): void => undefined;
  let startSave = (): void => undefined;
  const pendingSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const saving = new Promise<void>((resolve) => {
    startSave = resolve;
  });
  state.save.mockImplementationOnce(
    async (_keys: string[], settings: PersonalSection[]): Promise<boolean> => {
      startSave();
      await pendingSave;
      return saveSettings(_keys, settings);
    },
  );

  const add = addPersonalFavorite({ sectionUid: "projects", target: favorite });
  await saving;
  const newSection = addPersonalSection("Reading list");
  const reorder = reorderPersonalSidebar({
    movedUid: "projects",
    overUid: "reading",
    after: false,
  });
  releaseSave();
  await Promise.all([add, newSection, reorder]);

  expect(state.legacy.map(({ uid }) => uid)).toEqual([
    "projects",
    "reading",
    "new-section",
  ]);
  expect(
    state.saved.map((section) => [
      section.uid,
      section.Children.map((entry) => entry.uid),
    ]),
  ).toEqual([
    ["projects", [favorite]],
    ["reading", []],
    ["new-section", []],
  ]);
});

it("removes orphaned settings without deleting a moved section's Roam block", async () => {
  state.saved[1] = { ...state.saved[1], uid: "projects" };
  state.legacy = state.legacy.filter(({ uid }) => uid !== "projects");

  await removePersonalSection({ uid: "projects", text: "Projects" });

  expect(state.deleteBlock).not.toHaveBeenCalled();
  expect(state.saved.map(({ uid }) => uid)).toEqual(["reading"]);
});

it("seeds a missing settings entry from the section before adding a favorite", async () => {
  const old = "((old-block))";
  state.saved.pop();
  state.legacy[1].children = [
    {
      uid: "old-row",
      text: old,
      children: [],
      alias: { value: "Old favorite" },
    },
  ];

  await addPersonalFavorite({ sectionUid: "projects", target: favorite });

  expect(state.legacy[1]?.children?.map(({ text }) => text)).toEqual([
    old,
    favorite,
  ]);
  expect(state.saved[1]?.Children).toEqual([
    { uid: old, rowUid: "old-row", Alias: "Old favorite" },
    { uid: favorite, rowUid: "saved-row-1", Alias: "" },
  ]);
});

it("retries section placement without reversing the legacy move", async () => {
  state.saved[0].Settings.Alias = "Reading";
  state.saved[1].Settings.Alias = "Projects";
  failSecondWrite();
  const move = { movedUid: "reading", overUid: "projects", after: true };

  await expect(reorderPersonalSidebar(move)).rejects.toThrow(
    "Settings write failed",
  );
  expect(state.legacy.map(({ uid }) => uid)).toEqual(["projects", "reading"]);
  await reorderPersonalSidebar(move);

  expect(state.legacy.map(({ uid }) => uid)).toEqual(["projects", "reading"]);
  expect(state.saved.map(({ uid }) => uid)).toEqual(["projects", "reading"]);
  expect(state.saved.map((section) => section.Settings.Alias)).toEqual([
    "Projects",
    "Reading",
  ]);
});

it("keeps identical favorites in order across a partial move and retry", async () => {
  const other = "other";
  state.legacy[1].children = ["first", "middle", "second"].map((uid) => ({
    uid,
    text: uid === "middle" ? other : favorite,
    children: [],
    alias: { value: "" },
  }));
  state.saved[1].Children = [favorite, other, favorite].map((uid) => ({
    uid,
    Alias: "",
  }));
  failSecondWrite();
  const move = {
    sectionUid: "projects",
    movedUid: "first",
    overUid: "second",
    after: true,
  };

  await expect(reorderPersonalSidebar(move)).rejects.toThrow(
    "Settings write failed",
  );
  expect(state.legacy[1].children?.map((row) => row.uid)).toEqual([
    "middle",
    "second",
    "first",
  ]);
  await reorderPersonalSidebar(move);

  expect(state.legacy[1].children?.map((row) => row.uid)).toEqual([
    "middle",
    "second",
    "first",
  ]);
  expect(state.saved[1].Children.map((child) => child.uid)).toEqual([
    other,
    favorite,
    favorite,
  ]);
});

it("finishes a partially saved settings add without suppressing intentional duplicates", async () => {
  state.save.mockResolvedValueOnce(false);
  await expect(addPersonalSection("Reading list")).rejects.toThrow(
    "could not be saved",
  );
  await addPersonalSection("Reading list");
  expect(
    state.legacy.filter((row) => row.text === "Reading list"),
  ).toHaveLength(1);
  expect(
    state.saved.filter((section) => section.name === "Reading list"),
  ).toHaveLength(1);

  const add = {
    sectionUid: "projects",
    target: favorite,
    allowDuplicate: true,
  };
  state.save.mockRejectedValueOnce(new Error("Settings write failed"));
  await expect(addPersonalFavorite(add)).rejects.toThrow(
    "Settings write failed",
  );
  await addPersonalFavorite(add);
  expect(state.legacy[1].children).toHaveLength(1);
  expect(state.saved[1].Children).toHaveLength(1);
  await addPersonalFavorite(add);
  expect(state.legacy[1].children).toHaveLength(2);
  expect(state.saved[1].Children).toHaveLength(2);
});

it("retries an alias edit on the same row when the new alias matches its sibling", async () => {
  state.legacy[1].children = ["First", "Second"].map((value) => ({
    uid: value,
    text: favorite,
    children: [],
    alias: { value },
  }));
  state.saved[1].Children = ["First", "Second"].map((alias) => ({
    uid: favorite,
    Alias: alias,
  }));
  const edit = { sectionUid: "projects", childUid: "First", value: "Second" };
  failSecondWrite();

  await expect(savePersonalFavoriteAlias(edit)).rejects.toThrow(
    "Settings write failed",
  );
  await savePersonalFavoriteAlias(edit);

  expect(state.legacy[1].children?.map((row) => row.alias.value)).toEqual([
    "Second",
    "Second",
  ]);
  expect(state.saved[1].Children.map((child) => child.Alias)).toEqual([
    "Second",
    "Second",
  ]);
});

it("removes only the selected name-only orphan without deleting any block", async () => {
  state.saved.push(
    ...["First", "Second"].map((alias) =>
      PersonalSectionSchema.parse({
        name: "Orphan",
        Settings: { Alias: alias },
      }),
    ),
  );

  await removePersonalSection({ uid: "", text: "Orphan" }, 1);

  expect(state.deleteBlock).not.toHaveBeenCalled();
  expect(
    state.saved
      .filter((section) => section.name === "Orphan")
      .map((section) => section.Settings.Alias),
  ).toEqual(["First"]);
});

it("does not reuse a section UID still claimed under a previous name", async () => {
  state.legacy[1].text = "Renamed";
  state.saved[1].uid = "projects";

  await addPersonalSection("Renamed");

  expect(state.saved.map((section) => section.uid)).toEqual([
    "reading",
    "projects",
    "new-section",
  ]);
  expect(state.saved.map((section) => section.name)).toEqual([
    "Projects",
    "Projects",
    "Renamed",
  ]);
});

it("deletes the matching older alias when duplicate rows are out of order", async () => {
  const section = state.legacy[1];
  section.children = ["second", "first"].map((uid) => ({
    uid,
    text: favorite,
    children: [],
    alias: { value: uid },
  }));
  state.saved[1].Children = ["first", "second"].map((alias) => ({
    uid: favorite,
    Alias: alias,
  }));
  // The settings dialog shows the stored order and the bound legacy row ID.
  await removePersonalFavorite({ section, child: section.children[1] });

  expect(state.deleteBlock).toHaveBeenCalledExactlyOnceWith("first");
  expect(state.saved[1].Children.map((child) => child.Alias)).toEqual([
    "second",
  ]);
});

it("repairs a failed properties write while using legacy settings", async () => {
  state.migrated = false;
  state.saved = [];
  state.legacy[1].children = [
    { uid: "existing", text: favorite, alias: { value: "" }, children: [] },
  ];

  const add = {
    sectionUid: "projects",
    target: favorite,
    allowDuplicate: true,
  };
  failSecondWrite();
  await expect(addPersonalFavorite(add)).rejects.toThrow(
    "Settings write failed",
  );
  expect(state.legacy[1].children).toHaveLength(2);
  await addPersonalFavorite(add);
  expect(state.legacy[1].children).toHaveLength(2);
  expect(state.saved[1].Children).toHaveLength(2);

  state.save.mockRejectedValueOnce(new Error("Settings write failed"));
  await expect(addPersonalSection("Reading list")).rejects.toThrow(
    "Settings write failed",
  );
  await addPersonalSection("Reading list");
  expect(
    state.legacy.filter((section) => section.text === "Reading list"),
  ).toHaveLength(1);
  expect(
    state.saved.filter((section) => section.name === "Reading list"),
  ).toHaveLength(1);
});
