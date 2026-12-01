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
  reorderPersonalSidebar,
} from "~/utils/updatePersonalFavorites";

const state = vi.hoisted(() => ({
  legacy: [] as LeftSidebarPersonalSectionConfig[],
  saved: [] as PersonalSection[],
  save: vi.fn(),
  deleteBlock: vi.fn(),
}));

vi.mock("~/components/settings/utils/accessors", () => ({
  bulkReadSettings: () => ({
    personalSettings: { "Left sidebar": state.saved },
  }),
  isPersonalSettingsStoreReady: () => true,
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
vi.mock("roamjs-components/writes", () => ({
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
    // A config refresh returns new rows and leaves earlier snapshots intact.
    state.legacy = state.legacy.map((entry) =>
      entry === section
        ? {
            ...entry,
            children: [
              ...children,
              {
                uid: "saved-row",
                text: node.text,
                children: [],
                alias: { value: "" },
              },
            ],
          }
        : entry,
    );
    return Promise.resolve("saved-row");
  },
  deleteBlock: state.deleteBlock,
}));

const favorite = "((new-block))";

beforeEach(() => {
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
  state.save.mockImplementation(
    (_keys: string[], settings: PersonalSection[]): Promise<void> => {
      state.saved = settings;
      return Promise.resolve();
    },
  );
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
    async (_keys: string[], settings: PersonalSection[]): Promise<void> => {
      startSave();
      await pendingSave;
      state.saved = settings;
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

  await removePersonalSection("projects");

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
    { uid: old, Alias: "Old favorite" },
    { uid: favorite, Alias: "" },
  ]);
});

it("retries section placement without reversing the legacy move", async () => {
  state.saved[0].Settings.Alias = "Reading";
  state.saved[1].Settings.Alias = "Projects";
  state.save
    .mockImplementationOnce((_keys: string[], settings: PersonalSection[]) => {
      state.saved = settings;
      return Promise.resolve();
    })
    .mockRejectedValueOnce(new Error("Settings write failed"));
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

it("keeps distinct aliases attached to duplicate favorite rows when retrying a move", async () => {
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
  state.save.mockRejectedValueOnce(new Error("Settings write failed"));
  const move = {
    sectionUid: "projects",
    movedUid: "First",
    overUid: "Second",
    after: true,
  };

  await expect(reorderPersonalSidebar(move)).rejects.toThrow(
    "Settings write failed",
  );
  await reorderPersonalSidebar(move);

  expect(state.legacy[1]?.children?.map(({ uid }) => uid)).toEqual([
    "Second",
    "First",
  ]);
  expect(state.saved[1]?.Children.map((child) => child.Alias)).toEqual([
    "Second",
    "First",
  ]);
});
