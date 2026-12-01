import discourseConfigRef from "~/utils/discourseConfigRef";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import AutocompleteInput from "roamjs-components/components/AutocompleteInput";
import getAllPageNames from "roamjs-components/queries/getAllPageNames";
import {
  Button,
  ButtonGroup,
  Collapse,
  Dialog,
  InputGroup,
} from "@blueprintjs/core";
import createBlock from "roamjs-components/writes/createBlock";
import {
  PersonalNumberPanel,
  PersonalTextPanel,
} from "~/components/settings/components/BlockPropSettingPanels";
import {
  isQueryBlockRef,
  LeftSidebarPersonalSectionConfig,
  getLeftSidebarSettings,
  PersonalSectionChild,
} from "~/utils/getLeftSidebarSettings";
import { extractRef } from "roamjs-components/util";
import getTextByBlockUid from "roamjs-components/queries/getTextByBlockUid";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import { render as renderToast } from "roamjs-components/components/Toast";
import { refreshAndNotify, useConfig } from "~/components/LeftSidebarView";
import { SortableList, type SortableHandle } from "~/components/SortableList";
import { memo } from "react";
import getPageTitleByPageUid from "roamjs-components/queries/getPageTitleByPageUid";
import posthog from "posthog-js";
import {
  commands,
  SidebarCommandPopover,
} from "~/components/LeftSidebarCommands";
import { isSmartBlockUid } from "~/utils/isSmartBlockUid";
import {
  addPersonalFavorite,
  addPersonalSection,
  enablePersonalSectionChildren,
  removePersonalFavorite,
  removePersonalSection,
  renamePersonalSection,
  reorderPersonalSidebar,
  savePersonalFavoriteAlias,
  savePersonalSectionSetting,
} from "~/utils/updatePersonalFavorites";

const isSmartBlockButtonRef = (text: string): boolean => {
  if (!text.startsWith("((") || !text.endsWith("))")) return false;
  return isSmartBlockUid(extractRef(text));
};

const showWriteError = (content: string): void => {
  renderToast({
    content,
    intent: "danger",
    id: "personal-sidebar-write-error",
  });
};

const SectionItem = memo(
  ({
    section,
    setSettingsDialogSectionUid,
    pageNames,
    dragHandle,
    initiallyExpanded,
    orphanIndex,
  }: {
    section: LeftSidebarPersonalSectionConfig;
    setSettingsDialogSectionUid: (uid: string | null) => void;
    pageNames: string[];
    dragHandle: SortableHandle;
    initiallyExpanded?: boolean;
    orphanIndex: number;
  }) => {
    const ref = extractRef(section.text);
    const blockText = getTextByBlockUid(ref);
    const originalName = blockText || section.text;
    const [childInput, setChildInput] = useState("");
    const [childInputKey, setChildInputKey] = useState(0);

    const [expandedChildLists, setExpandedChildLists] = useState<Set<string>>(
      new Set(initiallyExpanded ? [section.uid] : []),
    );
    const isExpanded = expandedChildLists.has(section.uid);
    const isQuery = isQueryBlockRef(section.text);
    const [aliasValue, setAliasValue] = useState(
      section.settings?.alias?.value ?? "",
    );
    const aliasUpdateTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
    const [childSettingsUid, setChildSettingsUid] = useState<string | null>(
      null,
    );

    useEffect(() => {
      return () => {
        clearTimeout(aliasUpdateTimeoutRef.current);
        aliasUpdateTimeoutRef.current = undefined;
      };
    }, []);

    const toggleChildrenList = useCallback((sectionUid: string) => {
      setExpandedChildLists((prev) => {
        const next = new Set(prev);
        if (next.has(sectionUid)) {
          next.delete(sectionUid);
        } else {
          next.add(sectionUid);
        }
        return next;
      });
    }, []);

    const convertToComplexSection = async (): Promise<void> => {
      try {
        if (await enablePersonalSectionChildren(section.uid)) {
          setExpandedChildLists((prev) => new Set([...prev, section.uid]));
        }
      } catch {
        showWriteError("Failed to add section children");
      }
    };

    const removeSection = async (): Promise<void> => {
      try {
        await removePersonalSection(section, orphanIndex);
      } catch {
        showWriteError("Failed to remove section");
      }
    };

    const removeChild = async (child: PersonalSectionChild): Promise<void> => {
      try {
        await removePersonalFavorite({ section, child });
      } catch {
        showWriteError("Failed to remove child");
      }
    };

    const reorderChildren = (oldIndex: number, newIndex: number): void => {
      const moved = section.children?.[oldIndex];
      const over = section.children?.[newIndex];
      if (!moved?.uid || !over?.uid) return;
      void reorderPersonalSidebar({
        sectionUid: section.uid,
        movedUid: moved.uid,
        overUid: over.uid,
        after: oldIndex < newIndex,
      }).catch(() => showWriteError("Failed to reorder children"));
    };

    const resetAutocomplete = useCallback((nextValue = "") => {
      setChildInput(nextValue);

      // AutocompleteInput renders from its internal `query` state, which is only
      // initialized from the external `value` prop on mount. Bump the key to remount
      // it so the displayed input reflects the new parent state.
      setChildInputKey((prev) => prev + 1);
    }, []);

    const handleAliasChange = (value: string): void => {
      setAliasValue(value);
      clearTimeout(aliasUpdateTimeoutRef.current);
      aliasUpdateTimeoutRef.current = setTimeout(() => {
        void savePersonalSectionSetting(section.uid, {
          key: "Alias",
          value,
        }).catch(() => showWriteError("Failed to save section alias"));
      }, 300);
    };

    const handleAddChild = async (): Promise<void> => {
      if (!childInput || !section.childrenUid) return;
      const target = getPageUidByPageTitle(childInput) || childInput.trim();
      try {
        await addPersonalFavorite({
          sectionUid: section.uid,
          target,
          allowDuplicate: true,
        });
        resetAutocomplete("");
      } catch {
        showWriteError("Failed to add child");
      }
    };

    const sectionWithoutSettingsAndChildren =
      !section.settings?.uid && !section.childrenUid;

    if (isQuery) {
      return (
        <div className="personal-section rounded-md border border-gray-300 p-3 hover:bg-gray-50">
          <div
            {...dragHandle.attributes}
            {...dragHandle.listeners}
            className="group flex cursor-grab items-center gap-2 active:cursor-grabbing"
          >
            <InputGroup
              value={aliasValue}
              onChange={(e) => handleAliasChange(e.target.value)}
              placeholder="Alias…"
              small
            />
            <span className="flex-shrink-0 text-xs text-gray-400">
              {section.text}
            </span>
            <div className="flex-1" />
            <ButtonGroup minimal>
              <Button
                icon="settings"
                onClick={() => setSettingsDialogSectionUid(section.uid)}
                title="Edit section settings"
              />
              <Button
                icon="trash"
                intent="danger"
                onClick={() => void removeSection()}
                title="Remove section"
              />
            </ButtonGroup>
          </div>
        </div>
      );
    }

    return (
      <div
        key={section.uid}
        className="personal-section rounded-md p-3 hover:bg-gray-50"
        style={{
          border: "1px solid rgba(51, 51, 51, 0.2)",
        }}
      >
        <div
          {...dragHandle.attributes}
          {...dragHandle.listeners}
          className="group flex cursor-grab items-center active:cursor-grabbing"
        >
          {!sectionWithoutSettingsAndChildren && (
            <Button
              icon={isExpanded ? "chevron-down" : "chevron-right"}
              minimal
              small
              onClick={() => toggleChildrenList(section.uid)}
            />
          )}
          <div
            className={`flex-1 truncate ${sectionWithoutSettingsAndChildren ? "cursor-default" : "cursor-pointer"}`}
            onClick={() =>
              !sectionWithoutSettingsAndChildren &&
              toggleChildrenList(section.uid)
            }
          >
            <span className="font-medium">{originalName}</span>
          </div>
          <ButtonGroup minimal>
            <Button
              icon={sectionWithoutSettingsAndChildren ? "plus" : "settings"}
              title={
                sectionWithoutSettingsAndChildren
                  ? "Add children"
                  : "Edit section settings"
              }
              onClick={() =>
                sectionWithoutSettingsAndChildren
                  ? void convertToComplexSection()
                  : void setSettingsDialogSectionUid(section.uid)
              }
            />
            <Button
              icon="trash"
              intent="danger"
              onClick={() => void removeSection()}
              title="Remove section"
            />
          </ButtonGroup>
        </div>

        {!sectionWithoutSettingsAndChildren && (
          <Collapse isOpen={isExpanded}>
            <div className="ml-6 mt-3">
              <div className="mb-2 flex items-center gap-2">
                <AutocompleteInput
                  key={childInputKey}
                  value={childInput}
                  setValue={setChildInput}
                  placeholder="Add child page…"
                  options={pageNames}
                  maxItemsDisplayed={50}
                  autoFocus
                  onConfirm={() => void handleAddChild()}
                />
                <Button
                  icon="plus"
                  small
                  minimal
                  disabled={!childInput}
                  onClick={() => void handleAddChild()}
                  title="Add child"
                />
                <SidebarCommandPopover onSelect={resetAutocomplete} />
              </div>

              {(section.children || []).length > 0 && (
                <SortableList
                  items={section.children || []}
                  getId={(c) => c.uid}
                  onReorder={reorderChildren}
                  className="space-y-1"
                  renderItem={(child, handle) => {
                    const childAlias = child.alias?.value;
                    const isSettingsOpen = childSettingsUid === child.uid;
                    const childIsSmartBlockButtonRef = isSmartBlockButtonRef(
                      child.text,
                    );
                    const childDisplayTitle =
                      getPageTitleByPageUid(child.text) ||
                      getTextByBlockUid(extractRef(child.text)) ||
                      child.text;
                    return (
                      <>
                        <div
                          {...handle.attributes}
                          {...handle.listeners}
                          className="group flex cursor-grab items-center justify-between rounded bg-gray-50 p-2 hover:bg-gray-100 active:cursor-grabbing"
                        >
                          <div
                            className="mr-2 min-w-0 flex-1 truncate"
                            title={childDisplayTitle}
                          >
                            {childAlias && !childIsSmartBlockButtonRef ? (
                              <span>
                                <span className="font-medium">
                                  {childAlias}
                                </span>
                                <span className="ml-2 text-xs text-gray-400">
                                  ({childDisplayTitle})
                                </span>
                              </span>
                            ) : (
                              childDisplayTitle
                            )}
                          </div>
                          <ButtonGroup minimal className="flex-shrink-0">
                            {child.uid && !childIsSmartBlockButtonRef && (
                              <Button
                                icon="settings"
                                small
                                onClick={() => setChildSettingsUid(child.uid)}
                                title="Child settings"
                                className="opacity-0 transition-opacity group-hover:opacity-100"
                              />
                            )}
                            <Button
                              icon="trash"
                              small
                              intent="danger"
                              onClick={() => void removeChild(child)}
                              title="Remove child"
                            />
                          </ButtonGroup>
                        </div>
                        <Dialog
                          isOpen={isSettingsOpen}
                          onClose={() => setChildSettingsUid(null)}
                          title={`Settings for "${childDisplayTitle}"`}
                          style={{ width: "400px" }}
                        >
                          <div className="p-4">
                            <PersonalTextPanel
                              title="Alias"
                              description="Display name for this item"
                              settingKeys={[]}
                              initialValue={child.alias?.value ?? ""}
                              setter={(_keys, value) => {
                                void savePersonalFavoriteAlias({
                                  sectionUid: section.uid,
                                  childUid: child.uid,
                                  value,
                                }).catch(() =>
                                  showWriteError("Failed to save child alias"),
                                );
                              }}
                            />
                          </div>
                        </Dialog>
                      </>
                    );
                  }}
                />
              )}

              {(!section.children || section.children.length === 0) && (
                <div className="text-sm italic text-gray-400">
                  No children added yet
                </div>
              )}
            </div>
          </Collapse>
        )}
      </div>
    );
  },
);

SectionItem.displayName = "SectionItem";

export const LeftSidebarPersonalSections = ({
  expandedSectionUid,
}: {
  expandedSectionUid?: string;
}): React.ReactElement | null => {
  const { config } = useConfig();
  const { uid: personalSectionUid, sections } = config.personal;
  const [newSectionInput, setNewSectionInput] = useState("");
  const [settingsDialogSectionUid, setSettingsDialogSectionUid] = useState<
    string | null
  >(null);
  const sectionTitleUpdateTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    refreshAndNotify();
    const { uid, personal } = getLeftSidebarSettings(discourseConfigRef.tree);
    if (!uid || personal.uid) return;
    void createBlock({
      parentUid: uid,
      node: { text: window.roamAlphaAPI.user.uid() + "/Personal-Section" },
    })
      .then(refreshAndNotify)
      .catch(() => showWriteError("Failed to create personal section"));
  }, []);

  useEffect(() => () => clearTimeout(sectionTitleUpdateTimeoutRef.current), []);

  const addSection = async (sectionName: string): Promise<void> => {
    if (!sectionName) return;
    try {
      if (await addPersonalSection(sectionName)) {
        posthog.capture("Left Sidebar Personal Settings: Section Added", {
          sectionName,
        });
        setNewSectionInput("");
      }
    } catch {
      showWriteError("Failed to add section");
    }
  };

  const reorderSections = (oldIndex: number, newIndex: number): void => {
    const moved = sections[oldIndex];
    const over = sections[newIndex];
    if (!moved?.uid || !over?.uid) return;
    void reorderPersonalSidebar({
      movedUid: moved.uid,
      overUid: over.uid,
      after: oldIndex < newIndex,
    }).catch(() => showWriteError("Failed to reorder sections"));
  };

  const activeDialogSection = useMemo(() => {
    return sections.find((s) => s.uid === settingsDialogSectionUid) || null;
  }, [sections, settingsDialogSectionUid]);

  const pageNames = useMemo(() => getAllPageNames(), []);
  const pageAndCommandNames = useMemo(
    () => [...Object.keys(commands), ...pageNames],
    [pageNames],
  );

  if (!personalSectionUid) {
    return null;
  }
  return (
    <div className="flex flex-col gap-4 p-1">
      <div className="mb-2">
        <div className="mb-2 text-sm text-gray-600">
          Add pages or create custom sections with settings and children
        </div>
        <div className="flex items-center gap-2">
          <InputGroup
            value={newSectionInput}
            onChange={(e) => setNewSectionInput(e.target.value)}
            placeholder="Add section …"
            onKeyDown={(e) => {
              if (e.key === "Enter" && newSectionInput) {
                e.preventDefault();
                e.stopPropagation();
                void addSection(newSectionInput);
              }
            }}
          />
          <Button
            icon="plus"
            small
            minimal
            disabled={
              !newSectionInput ||
              sections.some((s) => s.text === newSectionInput)
            }
            onClick={() => void addSection(newSectionInput)}
          />
        </div>
      </div>

      <SortableList
        items={sections}
        getId={(section) =>
          section.uid || `orphan-${sections.indexOf(section)}`
        }
        onReorder={reorderSections}
        className="mt-2 space-y-2"
        renderItem={(section, handle) => (
          <SectionItem
            section={section}
            setSettingsDialogSectionUid={setSettingsDialogSectionUid}
            pageNames={pageAndCommandNames}
            dragHandle={handle}
            initiallyExpanded={section.uid === expandedSectionUid}
            orphanIndex={sections
              .filter((entry) => !entry.uid && entry.text === section.text)
              .indexOf(section)}
          />
        )}
      />

      {activeDialogSection && activeDialogSection.settings && (
        <Dialog
          isOpen={true}
          onClose={() => {
            setSettingsDialogSectionUid(null);
          }}
          title={`Settings for "${activeDialogSection.text}"`}
          style={{ width: "500px" }}
        >
          <div className="space-y-4 p-4">
            <div className="space-y-3">
              <div>
                <label className="mb-1 flex items-center text-sm font-medium">
                  Section title
                  <span
                    className="bp3-icon bp3-icon-info-sign ml-1"
                    title="Display name for this section"
                  />
                </label>
                <InputGroup
                  key={activeDialogSection.uid}
                  defaultValue={activeDialogSection.text}
                  onChange={(e) => {
                    const nextValue = e.target.value;
                    const sectionUid = activeDialogSection.uid;
                    clearTimeout(sectionTitleUpdateTimeoutRef.current);
                    sectionTitleUpdateTimeoutRef.current = setTimeout(() => {
                      void renamePersonalSection(sectionUid, nextValue).catch(
                        () => showWriteError("Failed to save section title"),
                      );
                    }, 300);
                  }}
                />
              </div>
              <PersonalNumberPanel
                title="Truncate-result?"
                description="Maximum characters to display"
                settingKeys={[]}
                initialValue={
                  activeDialogSection.settings.truncateResult?.value ?? 75
                }
                setter={(_keys, value) => {
                  void savePersonalSectionSetting(activeDialogSection.uid, {
                    key: "Truncate-result?",
                    value,
                  }).catch(() =>
                    showWriteError("Failed to save section settings"),
                  );
                }}
              />
              <PersonalNumberPanel
                title="Result-limit"
                description="Maximum number of children to display"
                settingKeys={[]}
                initialValue={
                  activeDialogSection.settings.resultLimit?.value ?? 10
                }
                min={0}
                setter={(_keys, value) => {
                  void savePersonalSectionSetting(activeDialogSection.uid, {
                    key: "Result-limit",
                    value,
                  }).catch(() =>
                    showWriteError("Failed to save section settings"),
                  );
                }}
              />
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
