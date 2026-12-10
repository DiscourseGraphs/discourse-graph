import { TFile, Notice } from "obsidian";
import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import { QueryEngine } from "~/services/QueryEngine";
import SearchBar from "./SearchBar";
import { DiscourseNode } from "~/types";
import DropdownSelect from "./DropdownSelect";
import { usePlugin } from "./PluginContext";
import {
  getNodeTypeById,
  getAndFormatImportSource,
  isAcceptedSchema,
  getUserNameById,
} from "~/utils/typeUtils";
import type { RelationInstance } from "~/types";
import {
  getNodeInstanceIdForFile,
  getRelationsForFile,
  resolveEndpointToFile,
  addRelation,
  removeRelationBySourceDestinationType,
  updateRelation,
} from "~/utils/relationsStore";
import { InfoTooltip } from "./InfoTooltip";
import { setFileDragData } from "./fileDragData";

type RelationTypeOption = {
  id: string;
  label: string;
  isSource: boolean;
};

type RelationshipSectionProps = {
  activeFile: TFile;
};

type AddRelationshipProps = RelationshipSectionProps & {
  onRelationsChange?: () => void;
};

const AddRelationship = ({
  activeFile,
  onRelationsChange,
}: AddRelationshipProps) => {
  const plugin = usePlugin();

  const [selectedRelationType, setSelectedRelationType] =
    useState<RelationTypeOption | null>(null);
  const [selectedNode, setSelectedNode] = useState<TFile | null>(null);
  const [isAddingRelation, setIsAddingRelation] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [compatibleNodeTypes, setCompatibleNodeTypes] = useState<
    DiscourseNode[]
  >([]);

  const queryEngineRef = useRef<QueryEngine | null>(null);

  const activeNodeTypeId = (() => {
    const fileCache = plugin.app.metadataCache.getFileCache(activeFile);
    return fileCache?.frontmatter?.nodeTypeId as string | undefined;
  })();

  useEffect(() => {
    if (!queryEngineRef.current) {
      queryEngineRef.current = new QueryEngine(plugin.app);
    }
  }, [plugin.app]);

  useEffect(() => {
    if (!selectedRelationType || !activeNodeTypeId) {
      setCompatibleNodeTypes([]);
      return;
    }

    const relations = plugin.settings.discourseRelations.filter(
      (relation) =>
        isAcceptedSchema(relation) &&
        relation.relationshipTypeId === selectedRelationType.id &&
        (selectedRelationType.isSource
          ? relation.sourceId === activeNodeTypeId
          : relation.destinationId === activeNodeTypeId),
    );

    const compatibleNodeTypeIds = relations.map((relation) =>
      selectedRelationType.isSource
        ? relation.destinationId
        : relation.sourceId,
    );

    const uniqueNodeTypeIds = [...new Set(compatibleNodeTypeIds)];
    const compatibleNodeTypes = uniqueNodeTypeIds
      .map((id) => getNodeTypeById(plugin, id))
      .filter(Boolean) as DiscourseNode[];

    setCompatibleNodeTypes(compatibleNodeTypes);
  }, [selectedRelationType, activeNodeTypeId, plugin, plugin.settings]);

  const getAvailableRelationTypes = useCallback(() => {
    if (!activeNodeTypeId) return [];

    const options: RelationTypeOption[] = [];

    const relevantRelations = plugin.settings.discourseRelations.filter(
      (relation) =>
        isAcceptedSchema(relation) &&
        (relation.sourceId === activeNodeTypeId ||
          relation.destinationId === activeNodeTypeId),
    );

    relevantRelations.forEach((relation) => {
      const relationType = plugin.settings.relationTypes.find(
        (type) => type.id === relation.relationshipTypeId,
      );

      if (!relationType) return;

      const isSource = relation.sourceId === activeNodeTypeId;

      const existingOption = options.find(
        (opt) => opt.id === relationType.id && opt.isSource === isSource,
      );

      if (!existingOption) {
        options.push({
          id: relationType.id,
          label: isSource ? relationType.label : relationType.complement,
          isSource,
        });
      }
    });

    return options;
  }, [activeNodeTypeId, plugin.settings]);

  const availableRelationTypes = useMemo(
    () => getAvailableRelationTypes(),
    [getAvailableRelationTypes],
  );

  // Auto-select the relation type if there's only one option
  useEffect(() => {
    if (
      availableRelationTypes.length === 1 &&
      !selectedRelationType &&
      availableRelationTypes[0]
    ) {
      setSelectedRelationType(availableRelationTypes[0]);
    }
  }, [availableRelationTypes, selectedRelationType]);

  const searchNodes = useCallback(
    (query: string): TFile[] => {
      if (!queryEngineRef.current) {
        setSearchError("Search engine not initialized");
        return [];
      }

      setSearchError(null);
      try {
        if (!activeNodeTypeId) {
          setSearchError("Active file does not have a node type");
          return [];
        }

        if (!selectedRelationType) {
          setSearchError("Please select a relationship type first");
          return [];
        }

        if (compatibleNodeTypes.length === 0) {
          setSearchError(
            "No compatible node types available for the selected relation type",
          );
          return [];
        }

        const nodeTypeIdsToSearch = compatibleNodeTypes.map((type) => type.id);

        const results = queryEngineRef.current.searchCompatibleNodeByTitle({
          query,
          compatibleNodeTypeIds: nodeTypeIdsToSearch,
          activeFile,
          selectedRelationType: selectedRelationType?.id || "",
        });

        if (results.length === 0 && query.length >= 2) {
          setSearchError(
            "No matching nodes found. Try a different search term.",
          );
        }

        return results;
      } catch (error) {
        setSearchError(
          error instanceof Error ? error.message : "Unknown search error",
        );
        return [];
      }
    },
    [activeFile, activeNodeTypeId, compatibleNodeTypes, selectedRelationType],
  );

  const renderNodeItem = (file: TFile, el: HTMLElement) => {
    const suggestionEl = el.createEl("div", {
      cls: "file-suggestion",
      attr: { style: "display: flex; align-items: center;" },
    });

    suggestionEl.createEl("div", {
      text: "📄",
      attr: { style: "margin-right: 8px;" },
    });

    suggestionEl.createEl("div", { text: file.basename });
  };

  const addRelationship = useCallback(async () => {
    if (!selectedRelationType || !selectedNode) return;

    const relationType = plugin.settings.relationTypes.find(
      (r) => r.id === selectedRelationType.id,
    );
    if (!relationType) return;

    try {
      const activeNodeId = await getNodeInstanceIdForFile(plugin, activeFile);
      const selectedNodeId = await getNodeInstanceIdForFile(
        plugin,
        selectedNode,
      );
      if (!activeNodeId || !selectedNodeId) {
        new Notice(
          "Could not resolve node instance IDs for the selected files.",
        );
        return;
      }
      const sourceId = selectedRelationType.isSource
        ? activeNodeId
        : selectedNodeId;
      const destId = selectedRelationType.isSource
        ? selectedNodeId
        : activeNodeId;

      const { alreadyExisted } = await addRelation(plugin, {
        type: selectedRelationType.id,
        source: sourceId,
        destination: destId,
      });

      if (alreadyExisted) {
        new Notice(
          `This ${relationType.label} relation already exists between these nodes.`,
        );
      } else {
        new Notice(
          `Successfully added ${relationType.label} with ${selectedNode.basename}`,
        );
      }

      onRelationsChange?.();
      resetState();
    } catch (error) {
      console.error("Failed to add relationship:", error);
      new Notice(
        `Failed to add relationship: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    }
  }, [
    activeFile,
    plugin,
    selectedNode,
    selectedRelationType,
    onRelationsChange,
  ]);

  const resetState = () => {
    setIsAddingRelation(false);
    setSelectedRelationType(null);
    setSelectedNode(null);
    setSearchError(null);
  };

  if (!isAddingRelation) {
    return (
      <button
        className="!bg-accent !text-on-accent mt-4 w-full cursor-pointer rounded border-0 px-3 py-2"
        onClick={() => setIsAddingRelation(true)}
      >
        Add a new relation
      </button>
    );
  }

  return (
    <div className="relationship-manager">
      <div className="relationship-type-selector mb-4">
        <label className="mb-2 block">Relationship Type:</label>
        <DropdownSelect<RelationTypeOption>
          options={availableRelationTypes}
          onSelect={(option) => option && setSelectedRelationType(option)}
          placeholder="Select relation type"
          getItemText={(option) => option.label}
        />
      </div>

      {compatibleNodeTypes.length > 0 && (
        <div className="mb-3">
          <div className="text-muted flex items-center gap-2 rounded bg-secondary p-2 text-sm">
            <span className="mr-2">💡</span>
            <span>
              You can link with:{" "}
              {compatibleNodeTypes.map((type) => (
                <span
                  key={type.id}
                  className="bg-modifier-border mr-1 rounded px-2 py-1 text-sm"
                >
                  {type.name}
                </span>
              ))}
            </span>
          </div>
        </div>
      )}

      <div className="mb-4">
        <label className="mb-2 block">Node to link with:</label>
        <SearchBar<TFile>
          asyncSearch={async (query) => Promise.resolve(searchNodes(query))}
          onSelect={setSelectedNode}
          placeholder={
            selectedRelationType
              ? "Search nodes (type at least 2 characters)..."
              : "Select a relationship type first"
          }
          getItemText={(node) => node.basename}
          renderItem={renderNodeItem}
          disabled={!selectedRelationType}
        />
        {searchError && (
          <div className="text-error mt-2 text-sm">
            Search error: {searchError}
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <button
          disabled={!selectedNode || !selectedRelationType}
          className={`flex-1 rounded border-0 px-3 py-2 ${
            selectedNode && selectedRelationType
              ? "!bg-accent !text-on-accent cursor-pointer"
              : "!bg-modifier-border !text-normal cursor-not-allowed"
          }`}
          onClick={() => void addRelationship()}
        >
          Confirm
        </button>

        <button
          className="!bg-modifier-border !text-normal cursor-pointer rounded border-0 px-3 py-2"
          onClick={resetState}
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

type LinkedEntry = {
  file: TFile;
  relation: RelationInstance;
};

type GroupedRelation = {
  relationTypeOptions: RelationTypeOption;
  linkedEntries: LinkedEntry[];
};

type CurrentRelationshipsProps = RelationshipSectionProps & {
  relationsVersion: number;
  onRelationsChange?: () => void;
};

const buildGroupedRelations = (
  relations: RelationInstance[],
  activeIds: Set<string>,
  plugin: ReturnType<typeof usePlugin>,
): Map<string, GroupedRelation> => {
  const map = new Map<string, GroupedRelation>();
  for (const r of relations) {
    const relationType = plugin.settings.relationTypes.find(
      (rt) => rt.id === r.type,
    );
    if (!relationType) continue;

    const isSource = activeIds.has(r.source);
    const relationLabel = isSource
      ? relationType.label
      : relationType.complement;
    const relationKey = `${r.type}-${isSource ? "source" : "target"}`;

    if (!map.has(relationKey)) {
      map.set(relationKey, {
        relationTypeOptions: {
          id: relationType.id,
          label: relationLabel,
          isSource,
        },
        linkedEntries: [],
      });
    }

    const group = map.get(relationKey)!;
    const otherId = isSource ? r.destination : r.source;
    const linkedFile = resolveEndpointToFile(plugin, otherId);
    if (
      linkedFile &&
      !group.linkedEntries.some((e) => e.relation.id === r.id)
    ) {
      group.linkedEntries.push({ file: linkedFile, relation: r });
    }
  }
  return map;
};

const CurrentRelationships = ({
  activeFile,
  relationsVersion,
  onRelationsChange,
}: CurrentRelationshipsProps) => {
  const plugin = usePlugin();
  const [acceptedGroups, setAcceptedGroups] = useState<GroupedRelation[]>([]);
  const [tentativeGroups, setTentativeGroups] = useState<GroupedRelation[]>([]);

  const loadCurrentRelationships = useCallback(async () => {
    const fileCache = plugin.app.metadataCache.getFileCache(activeFile);
    if (!fileCache?.frontmatter) return;

    const nodeInstanceId = await getNodeInstanceIdForFile(plugin, activeFile);
    const importedFromRid = fileCache.frontmatter.importedFromRid as
      | string
      | undefined;
    const activeIds = new Set<string>();
    if (nodeInstanceId) activeIds.add(nodeInstanceId);
    if (importedFromRid) activeIds.add(importedFromRid);
    if (activeIds.size === 0) return;

    const relations = await getRelationsForFile(plugin, activeFile);

    const accepted = relations.filter((r) => r.tentative !== false);
    const tentative = relations.filter((r) => r.tentative === false);

    const acceptedMap = buildGroupedRelations(accepted, activeIds, plugin);
    const tentativeMap = buildGroupedRelations(tentative, activeIds, plugin);

    setAcceptedGroups(Array.from(acceptedMap.values()));
    setTentativeGroups(Array.from(tentativeMap.values()));
  }, [activeFile, plugin]);

  useEffect(() => {
    void loadCurrentRelationships();
  }, [activeFile, loadCurrentRelationships, relationsVersion]);

  const deleteRelationship = useCallback(
    async (entry: LinkedEntry, relationTypeId: string) => {
      const relationType = plugin.settings.relationTypes.find(
        (r) => r.id === relationTypeId,
      );
      if (!relationType) return;

      try {
        await removeRelationBySourceDestinationType(
          plugin,
          entry.relation.source,
          entry.relation.destination,
          relationTypeId,
        );
        new Notice(
          `Successfully removed ${relationType.label} with ${entry.file.basename}`,
        );
        await loadCurrentRelationships();
        onRelationsChange?.();
      } catch (error) {
        console.error("Failed to delete relationship:", error);
        new Notice(
          `Failed to delete relationship: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    },
    [plugin, loadCurrentRelationships, onRelationsChange],
  );

  const acceptRelation = useCallback(
    async (relationId: string) => {
      try {
        await updateRelation(plugin, relationId, { tentative: true });
        await loadCurrentRelationships();
        onRelationsChange?.();
      } catch (error) {
        console.error("Failed to accept relationship:", error);
        new Notice(
          `Failed to accept relationship: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    },
    [plugin, loadCurrentRelationships, onRelationsChange],
  );

  const renderEntries = (
    group: GroupedRelation,
    renderAction: (entry: LinkedEntry) => React.ReactNode,
  ) => (
    <li
      key={`${group.relationTypeOptions.id}-${group.relationTypeOptions.isSource}`}
      className="border-modifier-border border-b px-3 py-2"
    >
      <div className="mb-1 flex items-center">
        <div className="mr-2">
          {group.relationTypeOptions.isSource ? "→" : "←"}
        </div>
        <div className="font-bold">{group.relationTypeOptions.label}</div>
      </div>
      <ul className="m-0 ml-6 list-none p-0">
        {group.linkedEntries.map((entry) => (
          <li key={entry.relation.id} className="mt-1 flex items-center gap-2">
            {/* No href: an <a href> makes Chromium write anchor markup into
                text/html, which Obsidian converts in preference to our link. */}
            <a
              role="link"
              tabIndex={0}
              className="text-accent-text flex-1 cursor-pointer"
              draggable
              onDragStart={(e) =>
                setFileDragData({
                  dataTransfer: e.dataTransfer,
                  app: plugin.app,
                  file: entry.file,
                  sourcePath: activeFile.path,
                })
              }
              onClick={() =>
                void plugin.app.workspace.openLinkText(
                  entry.file.path,
                  activeFile.path,
                )
              }
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void plugin.app.workspace.openLinkText(
                  entry.file.path,
                  activeFile.path,
                );
              }}
            >
              {entry.file.basename}
            </a>
            {(entry.relation.importedFromRid || entry.relation.authorId) && (
              <InfoTooltip
                content={
                  entry.relation.importedFromRid && entry.relation.authorId
                    ? `Relation by ${getUserNameById(plugin, entry.relation.authorId)}, imported from space ${getAndFormatImportSource(entry.relation.importedFromRid, plugin.settings.spaceNames)}`
                    : entry.relation.authorId
                      ? `Relation by ${getUserNameById(plugin, entry.relation.authorId)}`
                      : entry.relation.importedFromRid
                        ? `Imported from space ${getAndFormatImportSource(entry.relation.importedFromRid, plugin.settings.spaceNames)}`
                        : ""
                }
              />
            )}
            {renderAction(entry)}
          </li>
        ))}
      </ul>
    </li>
  );

  const hasAccepted = acceptedGroups.some((g) => g.linkedEntries.length > 0);
  const tentativeCount = tentativeGroups.reduce(
    (sum, g) => sum + g.linkedEntries.length,
    0,
  );
  const hasTentative = tentativeCount > 0;
  const [showTentative, setShowTentative] = useState(true);

  if (!hasAccepted && !hasTentative) return null;

  return (
    <>
      {hasAccepted && (
        <div className="current-relationships mb-6">
          <h4 className="mb-2 text-base font-medium">Current Relationships</h4>
          <ul className="border-modifier-border m-0 list-none rounded border p-0">
            {acceptedGroups.map(
              (group) =>
                group.linkedEntries.length > 0 &&
                renderEntries(group, (entry) => (
                  <button
                    className="!text-muted hover:!text-error flex h-6 w-6 cursor-pointer items-center justify-center border-0 !bg-transparent text-sm"
                    onClick={(e) => {
                      e.preventDefault();
                      void deleteRelationship(
                        entry,
                        group.relationTypeOptions.id,
                      );
                    }}
                    title="Delete relationship"
                  >
                    ×
                  </button>
                )),
            )}
          </ul>
        </div>
      )}
      {hasTentative && (
        <div className="tentative-relationships mb-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-base font-medium">
              {showTentative ? "Hide" : "Show"} ({tentativeCount}) tentative{" "}
              {tentativeCount === 1 ? "relation" : "relations"}
            </span>
            <div
              className={`checkbox-container ${showTentative ? "is-enabled" : ""}`}
              onClick={() => setShowTentative((v) => !v)}
            >
              <input type="checkbox" checked={showTentative} readOnly />
            </div>
          </div>
          {showTentative && (
            <ul className="border-modifier-border m-0 list-none rounded border p-0">
              {tentativeGroups.map(
                (group) =>
                  group.linkedEntries.length > 0 &&
                  renderEntries(group, (entry) => (
                    <button
                      className="!text-muted hover:!text-accent flex h-6 w-6 cursor-pointer items-center justify-center border-0 !bg-transparent text-sm"
                      onClick={(e) => {
                        e.preventDefault();
                        void acceptRelation(entry.relation.id);
                      }}
                      title="Accept relationship"
                    >
                      ✓
                    </button>
                  )),
              )}
            </ul>
          )}
        </div>
      )}
    </>
  );
};

export const RelationshipSection = ({
  activeFile,
}: RelationshipSectionProps) => {
  const plugin = usePlugin();
  const [relationsVersion, setRelationsVersion] = useState(0);
  const onRelationsChange = useCallback(() => {
    setRelationsVersion((v) => v + 1);
  }, []);

  useEffect(
    () => plugin.relationsIndex.onChange(onRelationsChange),
    [plugin, onRelationsChange],
  );

  return (
    <div className="relationship-manager">
      <CurrentRelationships
        activeFile={activeFile}
        relationsVersion={relationsVersion}
        onRelationsChange={onRelationsChange}
      />
      <AddRelationship
        activeFile={activeFile}
        onRelationsChange={onRelationsChange}
      />
    </div>
  );
};
