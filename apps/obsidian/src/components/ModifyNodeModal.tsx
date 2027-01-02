import { App, Modal, Notice, TFile } from "obsidian";
import { createRoot, Root } from "react-dom/client";
import {
  StrictMode,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { DiscourseNode } from "~/types";
import type DiscourseGraphPlugin from "~/index";
import { QueryEngine } from "~/services/QueryEngine";
import { isProvisionalSchema } from "~/utils/typeUtils";
import { getNodeTypeIdForFile } from "~/utils/relationsStore";
import { formatNodeName } from "~/utils/createNode";
import { validateNodeTitle } from "~/utils/validateNodeType";

// APFS and ext4 both enforce a 255 UTF-8 byte limit per filename component.
const MAX_FILENAME_BYTES = 255;
const MD_EXTENSION_BYTES = 3; // ".md"

const getByteLength = (str: string): number =>
  new TextEncoder().encode(str).byteLength;

// Remove characters from the end until the string fits within maxBytes.
const trimToByteLimit = (str: string, maxBytes: number): string => {
  if (getByteLength(str) <= maxBytes) return str;
  let trimmed = str;
  while (trimmed.length > 0 && getByteLength(trimmed) > maxBytes) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed;
};

const computeMaxTitleBytes = (nodeType: DiscourseNode | null): number => {
  const formatOverhead = nodeType
    ? getByteLength(formatNodeName("", nodeType) ?? "")
    : 0;
  return Math.max(1, MAX_FILENAME_BYTES - MD_EXTENSION_BYTES - formatOverhead);
};

type ModifyNodeFormProps = {
  nodeTypes: DiscourseNode[];
  onSubmit: (params: {
    nodeType: DiscourseNode;
    title: string;
    initialFile?: TFile; // for edit mode
    selectedExistingNode?: TFile;
    /** DiscourseRelation.id; when set, relation is created with currentFile as the other end. */
    relationshipId?: string;
    relationshipTargetFile?: TFile;
  }) => Promise<void>;
  onCancel: () => void;
  initialTitle?: string;
  initialNodeType?: DiscourseNode;
  /** Present in edit mode — the file being modified. Also drives `isEditMode`. */
  initialFile?: TFile;
  /** Context file for the "Relationship with …" block (editor "Turn into" flow). */
  currentFile?: TFile;
  /** Hides the search-existing-nodes dropdown. Used when intent is always to create
   *  (e.g. file explorer "Convert into"), not to reuse an existing node. */
  disableExistingNodeSearch?: boolean;
  plugin: DiscourseGraphPlugin;
};

export const ModifyNodeForm = ({
  nodeTypes,
  onSubmit,
  onCancel,
  initialTitle = "",
  initialNodeType,
  initialFile,
  currentFile,
  disableExistingNodeSearch = false,
  plugin,
}: ModifyNodeFormProps) => {
  const isEditMode = !!initialFile;
  const [title, setTitle] = useState(initialFile?.basename || initialTitle);
  const [selectedNodeType, setSelectedNodeType] =
    useState<DiscourseNode | null>(initialNodeType || null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedExistingNode, setSelectedExistingNode] =
    useState<TFile | null>(null);
  const [query, setQuery] = useState(initialFile?.basename || initialTitle);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<TFile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedRelationshipKey, setSelectedRelationshipKey] = useState<
    string | undefined
  >(undefined);
  const queryEngine = useRef(new QueryEngine(plugin.app));
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const debounceTimeoutRef = useRef<number | null>(null);
  const selectedFileRef = useRef<TFile | null>(null);

  const maxTitleBytes = useMemo(
    () => computeMaxTitleBytes(selectedNodeType),
    [selectedNodeType],
  );

  // Search for nodes when query changes (only in create mode, and only when search is enabled)
  useEffect(() => {
    if (isEditMode || disableExistingNodeSearch) {
      setSearchResults([]);
      return;
    }
    const searchQuery = query.trim();
    if (searchQuery.length < 2) {
      setSearchResults([]);
      return;
    }

    if (debounceTimeoutRef.current) {
      window.clearTimeout(debounceTimeoutRef.current);
    }

    setIsSearching(true);
    debounceTimeoutRef.current = window.setTimeout(() => {
      void (() => {
        try {
          const results = selectedNodeType
            ? queryEngine.current.searchDiscourseNodesByTitle(
                searchQuery,
                selectedNodeType.id,
              )
            : queryEngine.current.searchDiscourseNodesByTitle(searchQuery);
          setSearchResults(results);
        } catch (error) {
          console.error("Error searching nodes:", error);
          setSearchResults([]);
        } finally {
          setIsSearching(false);
        }
      })();
    }, 250);
    return () => {
      if (debounceTimeoutRef.current) {
        window.clearTimeout(debounceTimeoutRef.current);
      }
    };
  }, [query, selectedNodeType, isEditMode, disableExistingNodeSearch]);

  const isOpen = useMemo(() => {
    return (
      !disableExistingNodeSearch &&
      !selectedExistingNode &&
      isFocused &&
      searchResults.length > 0 &&
      query.trim().length >= 2
    );
  }, [
    disableExistingNodeSearch,
    selectedExistingNode,
    isFocused,
    searchResults.length,
    query,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [searchResults]);

  useEffect(() => {
    if (isOpen && titleInputRef.current && popoverRef.current) {
      const inputRect = titleInputRef.current.getBoundingClientRect();
      const popover = popoverRef.current;
      popover.style.top = `${inputRect.bottom + 4}px`;
      popover.style.left = `${inputRect.left}px`;
      popover.style.width = `${inputRect.width}px`;
    }
  }, [isOpen, query]);

  useEffect(() => {
    if (menuRef.current && isOpen && activeIndex >= 0) {
      const activeElement = menuRef.current.children[
        activeIndex
      ] as HTMLElement;
      if (activeElement) {
        activeElement.scrollIntoView({
          block: "nearest",
          behavior: "smooth",
        });
      }
    }
  }, [activeIndex, isOpen]);

  // Focus the content input on mount so users can start typing immediately,
  // with cursor placed at the end of any pre-filled text
  useEffect(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  useEffect(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.setCssStyles({ height: "auto" });
    el.style.height = `${el.scrollHeight}px`;
  }, [query]);

  // Determine available relationships based on current file and selected node type
  const availableRelationships = useMemo(() => {
    if (!currentFile || !selectedNodeType || isEditMode) {
      return [];
    }

    const currentFileCache = plugin.app.metadataCache.getFileCache(currentFile);
    const currentNodeTypeId = currentFileCache?.frontmatter?.nodeTypeId as
      | string
      | undefined;

    if (!currentNodeTypeId) {
      return [];
    }

    // Find all accepted relations that connect the current node type to the selected node type
    const relevantRelations = plugin.settings.discourseRelations.filter(
      (relation) => {
        if (isProvisionalSchema(relation)) return false;
        return (
          (relation.sourceId === currentNodeTypeId &&
            relation.destinationId === selectedNodeType.id) ||
          (relation.sourceId === selectedNodeType.id &&
            relation.destinationId === currentNodeTypeId)
        );
      },
    );

    const relations = relevantRelations
      .map((relation) => {
        const relationType = plugin.settings.relationTypes.find(
          (rt) => rt.id === relation.relationshipTypeId,
        );
        if (!relationType || isProvisionalSchema(relationType)) return null;

        const isCurrentFileSource = relation.sourceId === currentNodeTypeId;
        return {
          relationTypeId: relation.relationshipTypeId,
          label: isCurrentFileSource
            ? relationType.label
            : relationType.complement,
          isCurrentFileSource,
          uniqueKey: relation.id,
        };
      })
      .filter(Boolean) as Array<{
      relationTypeId: string;
      label: string;
      isCurrentFileSource: boolean;
      uniqueKey: string;
    }>;

    return [
      ...relations,
      {
        uniqueKey: "",
        label: "No relation",
        relationTypeId: "",
        isCurrentFileSource: false,
      },
    ];
  }, [currentFile, selectedNodeType, isEditMode, plugin]);

  // Default to first option when list appears or selection is no longer valid
  useEffect(() => {
    const first = availableRelationships[0];
    if (!first) return;
    const isValid =
      selectedRelationshipKey !== undefined &&
      availableRelationships.some(
        (r) => r.uniqueKey === selectedRelationshipKey,
      );
    if (isValid) return;
    setSelectedRelationshipKey(first.uniqueKey);
  }, [availableRelationships, selectedRelationshipKey]);

  const isFormValid = title.trim() && selectedNodeType;

  const handleSelect = useCallback(
    async (file: TFile) => {
      selectedFileRef.current = file;
      setSelectedExistingNode(file);
      setQuery(file.basename);
      setTitle(file.basename);
      // Auto-detect node type from the selected file's frontmatter
      const nodeTypeId = await getNodeTypeIdForFile(plugin, file);
      if (nodeTypeId && selectedFileRef.current === file) {
        const detected = nodeTypes.find((nt) => nt.id === nodeTypeId);
        if (detected) setSelectedNodeType(detected);
      }
    },
    [nodeTypes, plugin],
  );

  const handleClearSelection = useCallback(() => {
    selectedFileRef.current = null;
    setSelectedExistingNode(null);
    setQuery("");
    setTitle("");
    setTimeout(() => {
      titleInputRef.current?.focus();
    }, 50);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (selectedExistingNode) {
      // If locked, only handle Escape
      if (e.key === "Escape") {
        e.preventDefault();
        handleClearSelection();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev < searchResults.length - 1 ? prev + 1 : prev,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev > 0 ? prev - 1 : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (isOpen && searchResults[activeIndex]) {
        void handleSelect(searchResults[activeIndex]);
      } else if (isFormValid && !isSubmitting) {
        void handleConfirm();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  const handleNodeTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedId = e.target.value;
    const newSelectedType =
      nodeTypes.find((nt) => nt.id === selectedId) || null;
    setSelectedNodeType(newSelectedType);

    if (selectedExistingNode) {
      selectedFileRef.current = null;
      setSelectedExistingNode(null);
      setQuery("");
      setTitle("");
    } else {
      const newMaxBytes = computeMaxTitleBytes(newSelectedType);
      if (getByteLength(query) > newMaxBytes) {
        const trimmed = trimToByteLimit(query, newMaxBytes);
        setQuery(trimmed);
        setTitle(trimmed);
      }
    }

    setSelectedRelationshipKey(undefined);
  };

  const handleQueryChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newQuery = trimToByteLimit(e.target.value, maxTitleBytes);
    setQuery(newQuery);
    setTitle(newQuery);
    if (selectedExistingNode) {
      setSelectedExistingNode(null);
    }
  };

  const handleConfirm = useCallback(async () => {
    if (!isFormValid || isSubmitting) {
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      new Notice("Please enter a title", 3000);
      return;
    }

    if (!selectedNodeType) {
      new Notice("Please select a node type", 3000);
      return;
    }

    // Check here, before the modal closes and the typed title is lost.
    if (!isEditMode && !selectedExistingNode) {
      const titleValidation = validateNodeTitle(trimmedTitle);
      if (!titleValidation.isValid) {
        new Notice(`${titleValidation.error}`, 5000);
        return;
      }
    }

    try {
      setIsSubmitting(true);
      const key =
        selectedRelationshipKey ?? availableRelationships[0]?.uniqueKey ?? "";
      const selectedRel = key
        ? availableRelationships.find((r) => r.uniqueKey === key)
        : undefined;
      await onSubmit({
        nodeType: selectedNodeType,
        title: trimmedTitle,
        initialFile,
        selectedExistingNode: selectedExistingNode || undefined,
        relationshipId: selectedRel?.uniqueKey || undefined,
        relationshipTargetFile: currentFile || undefined,
      });
      onCancel();
    } catch (error) {
      console.error(
        `Error ${isEditMode ? "modifying" : "creating"} node:`,
        error,
      );
      new Notice(
        `Error ${isEditMode ? "modifying" : "creating"} node: ${error instanceof Error ? error.message : String(error)}`,
        5000,
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    isFormValid,
    isSubmitting,
    onSubmit,
    onCancel,
    title,
    selectedNodeType,
    isEditMode,
    initialFile,
    selectedExistingNode,
    selectedRelationshipKey,
    currentFile,
    availableRelationships,
  ]);

  return (
    <div>
      <h2>{isEditMode ? "Modify discourse node" : "Create discourse node"}</h2>
      <div className="setting-item">
        <div className="setting-item-name">Content</div>
        <div className="setting-item-control">
          {selectedExistingNode ? (
            // Locked state: show selected node with clear button
            <div className="relative flex w-full items-start">
              <textarea
                value={selectedExistingNode.basename}
                readOnly
                disabled={isSubmitting}
                rows={1}
                className="font-inherit border-background-modifier-border bg-background-secondary text-text-normal min-h-[2.5em] w-full cursor-default resize-none overflow-y-auto rounded-md border p-2 pr-8"
              />
              <button
                onClick={handleClearSelection}
                className="text-muted hover:text-normal absolute right-2 top-2 flex h-4 w-4 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-xs"
                aria-label="Clear selection"
                type="button"
                disabled={isSubmitting}
              >
                ✕
              </button>
            </div>
          ) : (
            // Search input with popover (only in create mode)
            <div className="relative w-full">
              <textarea
                ref={titleInputRef}
                placeholder={
                  isEditMode
                    ? "Enter new content"
                    : disableExistingNodeSearch
                      ? selectedNodeType
                        ? `Enter ${selectedNodeType.name.toLowerCase()} content`
                        : "Enter content"
                      : selectedNodeType
                        ? `Search for existing ${selectedNodeType.name.toLowerCase()} or enter new content`
                        : "Search for existing nodes or enter new content"
                }
                value={query}
                onChange={handleQueryChange}
                onKeyDown={handleKeyDown}
                onFocus={() => {
                  if (!isEditMode && !disableExistingNodeSearch) {
                    setIsFocused(true);
                  }
                }}
                onBlur={() => {
                  setTimeout(() => setIsFocused(false), 200);
                }}
                disabled={isSubmitting}
                rows={1}
                className="font-inherit border-background-modifier-border bg-background-primary text-text-normal min-h-[2.5em] w-full resize-none overflow-hidden rounded-md border p-2"
                autoComplete="off"
              />
              {getByteLength(query) >= maxTitleBytes && (
                <p className="text-error mt-1 text-xs">
                  Character limit reached
                </p>
              )}
              {isOpen && !isEditMode && (
                <div
                  ref={popoverRef}
                  className="suggestion-container fixed z-[1000] mt-1 max-h-[256px] overflow-y-auto rounded-[var(--radius-s)] border border-[var(--background-modifier-border)] bg-[var(--background-primary)] shadow-[var(--shadow-s)]"
                >
                  <ul
                    ref={menuRef}
                    className="suggestion-list m-0 list-none py-1"
                  >
                    {isSearching ? (
                      <li className="suggestion-item py-2 text-[var(--text-muted)]">
                        Searching...
                      </li>
                    ) : searchResults.length === 0 ? (
                      <li className="suggestion-item py-2 text-[var(--text-muted)]">
                        No results found
                      </li>
                    ) : (
                      searchResults.map((file, index) => (
                        <li
                          key={file.path}
                          className={`suggestion-item flex cursor-pointer items-center gap-2 py-2 ${
                            index === activeIndex
                              ? "is-selected bg-[var(--background-modifier-hover)]"
                              : "bg-transparent"
                          }`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            void handleSelect(file);
                          }}
                          onMouseEnter={() => setActiveIndex(index)}
                        >
                          <span>{file.basename}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="setting-item">
        <div className="setting-item-name">Type</div>
        <div className="setting-item-control">
          <select
            value={selectedNodeType?.id || ""}
            onChange={handleNodeTypeChange}
            disabled={isSubmitting || isEditMode}
            className="w-full"
          >
            <option value="">Select node type</option>
            {nodeTypes.map((nodeType) => (
              <option key={nodeType.id} value={nodeType.id}>
                {nodeType.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {availableRelationships.length > 0 && !isEditMode && currentFile && (
        <div className="setting-item">
          <div className="setting-item-name">
            Relationship with &quot;{currentFile.basename}&quot;
          </div>
          <div className="setting-item-control">
            <select
              value={
                selectedRelationshipKey ??
                availableRelationships[0]?.uniqueKey ??
                ""
              }
              onChange={(e) => setSelectedRelationshipKey(e.target.value)}
              disabled={isSubmitting}
              className="w-full"
            >
              {availableRelationships.map((rel) => (
                <option key={rel.uniqueKey || "none"} value={rel.uniqueKey}>
                  {rel.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="modal-button-container mt-5 flex justify-end gap-2">
        <button
          type="button"
          className="mod-normal"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          Cancel
        </button>
        <button
          type="button"
          className="mod-cta"
          onClick={() => {
            void handleConfirm();
          }}
          disabled={!isFormValid || isSubmitting}
        >
          {isSubmitting
            ? isEditMode
              ? "Modifying..."
              : "Creating..."
            : "Confirm"}
        </button>
      </div>
    </div>
  );
};

type ModifyNodeModalProps = {
  nodeTypes: DiscourseNode[];
  plugin: DiscourseGraphPlugin;
  onSubmit: (params: {
    nodeType: DiscourseNode;
    title: string;
    initialFile?: TFile;
    selectedExistingNode?: TFile;
    relationshipId?: string;
    relationshipTargetFile?: TFile;
  }) => Promise<void>;
  initialTitle?: string;
  initialNodeType?: DiscourseNode;
  /** Present in edit mode — the file being modified. */
  initialFile?: TFile;
  /** Context file for the "Relationship with …" block (editor "Turn into" flow). */
  currentFile?: TFile;
  /** See `ModifyNodeFormProps.disableExistingNodeSearch`. */
  disableExistingNodeSearch?: boolean;
};

class ModifyNodeModal extends Modal {
  private nodeTypes: DiscourseNode[];
  private onSubmit: (params: {
    nodeType: DiscourseNode;
    title: string;
    initialFile?: TFile;
    selectedExistingNode?: TFile;
    relationshipId?: string;
    relationshipTargetFile?: TFile;
  }) => Promise<void>;
  private root: Root | null = null;
  private initialTitle?: string;
  private initialNodeType?: DiscourseNode;
  private initialFile?: TFile;
  private currentFile?: TFile;
  private disableExistingNodeSearch: boolean;
  private plugin: DiscourseGraphPlugin;

  constructor(app: App, props: ModifyNodeModalProps) {
    super(app);
    this.nodeTypes = props.nodeTypes;
    this.onSubmit = props.onSubmit;
    this.initialTitle = props.initialTitle;
    this.initialNodeType = props.initialNodeType;
    this.initialFile = props.initialFile;
    this.currentFile = props.currentFile;
    this.disableExistingNodeSearch = props.disableExistingNodeSearch ?? false;
    this.plugin = props.plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();

    this.root = createRoot(contentEl);
    this.root.render(
      <StrictMode>
        <ModifyNodeForm
          nodeTypes={this.nodeTypes}
          onSubmit={this.onSubmit}
          onCancel={() => this.close()}
          initialTitle={this.initialTitle}
          initialNodeType={this.initialNodeType}
          initialFile={this.initialFile}
          currentFile={this.currentFile}
          disableExistingNodeSearch={this.disableExistingNodeSearch}
          plugin={this.plugin}
        />
      </StrictMode>,
    );
  }

  onClose() {
    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
    const { contentEl } = this;
    contentEl.empty();
  }
}
export default ModifyNodeModal;
