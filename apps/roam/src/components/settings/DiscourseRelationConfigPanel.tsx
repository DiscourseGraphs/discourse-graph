import {
  Alert,
  Button,
  InputGroup,
  Intent,
  Label,
  Menu,
  MenuItem,
  Spinner,
  SpinnerSize,
  Tab,
  Tabs,
  Tag,
  Tooltip,
  HTMLTable,
  ControlGroup,
  FocusStyleManager,
} from "@blueprintjs/core";
import type cytoscape from "cytoscape";
import SortableTableHeader from "../SortableTableHeader";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import createBlock from "roamjs-components/writes/createBlock";
import deleteBlock from "roamjs-components/writes/deleteBlock";
import getBasicTreeByParentUid from "roamjs-components/queries/getBasicTreeByParentUid";
import getShallowTreeByParentUid from "roamjs-components/queries/getShallowTreeByParentUid";
import type {
  InputTextNode,
  RoamBasicNode,
  TreeNode,
} from "roamjs-components/types";
import MenuItemSelect from "roamjs-components/components/MenuItemSelect";
import setInputSetting from "roamjs-components/util/setInputSetting";
import toFlexRegex from "roamjs-components/util/toFlexRegex";
import useSubTree from "roamjs-components/hooks/useSubTree";
import refreshConfigTree from "~/utils/refreshConfigTree";
import triplesToBlocks from "~/utils/triplesToBlocks";
import getFullTreeByParentUid from "roamjs-components/queries/getFullTreeByParentUid";
import { render as renderToast } from "roamjs-components/components/Toast";
import getPageTitleByPageUid from "roamjs-components/queries/getPageTitleByPageUid";
import updateBlock from "roamjs-components/writes/updateBlock";
import getTextByBlockUid from "roamjs-components/queries/getTextByBlockUid";
import getDiscourseNodes, {
  getRelationEndpointNodeTypes,
} from "~/utils/getDiscourseNodes";
import { isRelationComplete } from "~/utils/isRelationComplete";
import { getConditionLabels } from "~/utils/conditionToDatalog";
import { formatHexColor } from "./DiscourseNodeCanvasSettings";
import posthog from "posthog-js";
import { getSetting, setSetting } from "~/utils/extensionSettings";
import { getStoredRelationsEnabled } from "~/utils/storedRelations";
import {
  setGlobalSetting,
  getGlobalSettings,
} from "~/components/settings/utils/accessors";
import { GLOBAL_KEYS } from "~/components/settings/utils/settingKeys";
import { RenderRoamBlock } from "~/utils/roamReactComponents";
import {
  getNextRelationSort,
  sortRelations,
  type RelationSort,
  type RelationSortColumn,
} from "~/utils/sortRelations";
import {
  acceptImportedRelationSchema,
  readRelationSchemaImportMeta,
  type RelationSchemaImportMeta,
} from "~/utils/relationSchemaAcceptance";
import { getReifiedRelations } from "~/utils/createReifiedBlock";
import { ridToSpaceUriAndLocalId } from "@repo/database/lib/rid";
import { ROAM_URL_PREFIX } from "~/utils/canonicalRoamUrl";
import { deleteRelationSchema } from "~/utils/deleteRelationSchema";
import internalError from "~/utils/internalError";

const DEFAULT_SELECTED_RELATION = {
  display: "none",
  top: 0,
  left: 0,
  relation: "references",
  id: "",
};

const edgeDisplayByUid = (uid: string) =>
  uid === "*"
    ? "Any"
    : getPageTitleByPageUid(uid).replace(/^discourse-graph\/nodes\//, "") ||
      getTextByBlockUid(uid);

export const RelationEditPanel = ({
  editingRelationInfo,
  nodes,
  configuredNodeTypes,
  back,
  translatorKeys,
  previewUid,
}: {
  editingRelationInfo: TreeNode;
  back: () => void;
  nodes: Record<string, { label: string; format: string; color: string }>;
  configuredNodeTypes: string[];
  translatorKeys: string[];
  previewUid: string;
}) => {
  const nodeFormatsByLabel = useMemo(
    () =>
      Object.fromEntries(
        Object.values(nodes).map(({ label, format }) => [label, format]),
      ),
    [nodes],
  );
  const storedRelationsEnabled = getStoredRelationsEnabled();
  const containerRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);
  const cyRef = useRef<cytoscape.Core>();
  const sourceRef = useRef<cytoscape.NodeSingular>();
  const editingRef = useRef<cytoscape.NodeSingular>();
  const blockClickRef = useRef(false);
  const showBackWarning = useRef(false);
  const [hasChanges, setHasChanges] = useState(false);
  const unsavedChanges = useCallback(() => {
    showBackWarning.current = true;
    setHasChanges(true);
  }, []);
  const [backWarningOpen, setBackWarningOpen] = useState(false);
  const clearEditingRef = useCallback(() => {
    if (editingRef.current) {
      editingRef.current.style("border-width", 0);
      editingRef.current.unlock();
      editingRef.current = undefined;
    }
  }, [editingRef]);
  const clearSourceRef = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.style("background-color", "#888888");
      sourceRef.current.unlock();
      sourceRef.current = undefined;
    }
  }, [sourceRef]);
  const [selectedRelation, setSelectedRelation] = useState(
    DEFAULT_SELECTED_RELATION,
  );
  const [tab, setTab] = useState(0);
  const relation = getGlobalSettings().Relations[editingRelationInfo.uid];
  const initialSourceUid = relation?.source ?? "";
  const initialSource = useMemo(
    () => edgeDisplayByUid(initialSourceUid),
    [initialSourceUid],
  );
  const [source, setSource] = useState(initialSourceUid);
  const initialDestinationUid = relation?.destination ?? "";
  const initialDestination = useMemo(
    () => edgeDisplayByUid(initialDestinationUid),
    [initialDestinationUid],
  );
  const [destination, setDestination] = useState(initialDestinationUid);
  const [label, setLabel] = useState(editingRelationInfo.text);
  const [complement, setComplement] = useState(relation?.complement ?? "");

  const edgeCallback = useCallback(
    (edge: cytoscape.EdgeSingular) => {
      edge.on("click", (e) => {
        if (blockClickRef.current) {
          return;
        }
        e.stopPropagation();
        clearEditingRef();
        clearSourceRef();
        if (e.originalEvent.ctrlKey) {
          cyRef.current?.remove(edge);
          unsavedChanges();
        } else {
          setSelectedRelation({
            display: "block",
            // The menu is positioned in canvas pixels, which differ from model coordinates once the canvas is fitted.
            top: e.renderedPosition.y,
            left: e.renderedPosition.x,
            relation: edge.data("relation"),
            id: edge.id(),
          });
        }
      });
    },
    [
      clearSourceRef,
      clearEditingRef,
      setSelectedRelation,
      cyRef,
      blockClickRef,
      unsavedChanges,
    ],
  );
  const nodeCallback = useCallback(
    (n: cytoscape.NodeSingular) => {
      n.on("click", (e) => {
        if (blockClickRef.current) {
          return;
        }
        e.stopPropagation();
        setSelectedRelation(DEFAULT_SELECTED_RELATION);
        if (
          e.originalEvent.ctrlKey &&
          !["source", "destination"].includes(n.id())
        ) {
          clearSourceRef();
          clearEditingRef();
          cyRef.current?.remove(n);
          unsavedChanges();
        } else if (e.originalEvent.shiftKey) {
          clearEditingRef();
          if (sourceRef.current) {
            const source = sourceRef.current.id();
            const target = n.id();
            if (source !== target) {
              const data = {
                id: `${source}-${target}`,
                source,
                target,
                relation: "references",
              };
              if (
                cyRef.current &&
                cyRef.current
                  .edges()
                  .every((e) => (e as cytoscape.EdgeSingular).id() !== data.id)
              ) {
                const edge = cyRef.current?.add({ data })[0];
                if (edge) edgeCallback(edge);
              }
            }
            clearSourceRef();
          } else if (!["source", "destination"].includes(n.id())) {
            n.style("background-color", "#000000");
            n.lock();
            sourceRef.current = n;
          }
        } else {
          clearSourceRef();
          if (editingRef.current) {
            clearEditingRef();
          } else if (!["source", "destination"].includes(n.id())) {
            editingRef.current = n;
            editingRef.current.lock();
            containerRef.current?.focus();
            n.style("border-width", 4);
          }
        }
      });

      n.on("dragfree", unsavedChanges);
    },
    [
      sourceRef,
      cyRef,
      edgeCallback,
      editingRef,
      containerRef,
      clearEditingRef,
      clearSourceRef,
      blockClickRef,
      unsavedChanges,
    ],
  );
  const ifTree = useMemo(
    () =>
      editingRelationInfo.children.find((t) => toFlexRegex("if").test(t.text))
        ?.children || [],
    [editingRelationInfo],
  );
  const initialElements = useMemo(
    () =>
      ifTree.map((andTree) => {
        const initialNodes = [
          initialSource,
          initialDestination,
          "source",
          "destination",
        ];
        const { nodes, edges, positions } = andTree.children.reduce(
          ({ nodes, edges, positions }, node) => {
            const source = node.text;
            if (toFlexRegex("node positions").test(source)) {
              return {
                nodes,
                edges,
                positions: Object.fromEntries(
                  node.children.map((c) => [c.text, c.children[0]?.text]),
                ),
              };
            } else {
              if (!initialNodes.includes(source)) nodes.add(source);
              const target = node.children[0]?.children?.[0]?.text || "";
              if (!initialNodes.includes(target)) nodes.add(target);
              edges.add({
                source,
                target,
                relation: (node.children[0]?.text || "").toLowerCase(),
              });
              return { nodes, edges, positions };
            }
          },
          {
            nodes: new Set(),
            edges: new Set<{
              source: string;
              target: string;
              relation: string;
            }>(),
            positions: {} as Record<string, string>,
          },
        );
        const elementNodes = Array.from(nodes)
          .map((node) => ({ id: (idRef.current++).toString(), node }))
          .concat([
            { id: "source", node: initialSource },
            { id: "destination", node: initialDestination },
          ])
          .map((data, i, all) => ({
            data,
            position: positions[data.id]
              ? {
                  x: Number(positions[data.id].split(" ")[0]),
                  y: Number(positions[data.id].split(" ")[1]),
                }
              : {
                  x: Math.sin((2 * Math.PI * i) / all.length) * 150 + 200,
                  y: Math.cos((2 * Math.PI * i) / all.length) * 150 + 200,
                },
          }));
        return [
          ...elementNodes,
          ...Array.from(edges).map(({ source, target, relation }) => {
            const sourceId = elementNodes.find((n) => n.data.node === source)
              ?.data?.id;
            const targetId = ["source", "destination"].includes(target)
              ? target
              : elementNodes.find((n) => n.data.node === target)?.data?.id;
            return {
              data: {
                id: `${sourceId}-${targetId}`,
                source: sourceId,
                target: targetId,
                relation,
              },
            };
          }),
        ];
      }),
    [ifTree, initialDestination, initialSource],
  );
  const elementsRef = useRef(
    initialElements.length
      ? initialElements
      : [
          [
            {
              data: {
                id: "source",
                node: initialSource,
              },
              position: {
                x: 200,
                y: 50,
              },
            },
            {
              data: {
                id: "destination",
                node: initialDestination,
              },
              position: {
                x: 200,
                y: 350,
              },
            },
          ],
        ],
  );
  const saveCyToElementRef = useCallback(
    (t: number) => {
      if (!cyRef.current) return;
      const nodes = cyRef.current.nodes();
      const edges = cyRef.current.edges();
      elementsRef.current[t] = [
        ...nodes.map((n) => ({ data: n.data(), position: n.position() })),
        ...edges.map((n) => ({ data: n.data() })),
      ];
    },
    [cyRef, elementsRef],
  );
  const [tabs, setTabs] = useState(
    initialElements.length ? initialElements.map((_, i) => i) : [0],
  );

  const loadCytoscape = useCallback(async () => {
    if (storedRelationsEnabled) return;
    cyRef.current?.destroy?.();
    const cytoscape = await window.RoamLazy?.Cytoscape();
    if (!cytoscape) return;
    const cy = cytoscape({
      container: containerRef.current,
      elements: elementsRef.current[tab],
      style: [
        {
          selector: "node",
          style: {
            "background-color": "#888888",
            label: "data(node)",
            shape: "round-rectangle",
            color: "#ffffff",
            "text-wrap": "wrap",
            "text-halign": "center",
            "text-valign": "center",
            "text-max-width": "54",
            width: 60,
            height: 60,
            "font-size": 12,
            "border-color": "black",
          },
        },
        {
          selector: "edge",
          style: {
            width: 10,
            "line-color": "#ccc",
            "target-arrow-color": "#ccc",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
            label: "data(relation)",
          },
        },
      ],

      layout: {
        name: "preset",
        padding: 40,
        fit: false,
      },
      // Zoom and pan stay programmatic so the overflow fit below works; users still can't zoom or pan.
      zoomingEnabled: true,
      userZoomingEnabled: false,
      panningEnabled: true,
      userPanningEnabled: false,
      maxZoom: 1,
      boxSelectionEnabled: false,
    });
    cyRef.current = cy;
    // Nodes saved on a wider canvas would sit out of reach; zoom out only when they overflow.
    const bounds = cy.elements().boundingBox({});
    if (bounds.x2 > cy.width() || bounds.y2 > cy.height())
      cy.fit(undefined, 40);
    cy.on("click", (e) => {
      if (blockClickRef.current) {
        return;
      }
      const { position } = e;
      const id = (idRef.current++).toString();
      const node = cy.add({
        data: { id, node: `Block${id}` },
        position,
      });
      unsavedChanges();
      nodeCallback(node);
      clearEditingRef();
      clearSourceRef();
      setSelectedRelation(DEFAULT_SELECTED_RELATION);
    });
    cyRef.current.nodes().forEach(nodeCallback);
    cyRef.current.edges().forEach(edgeCallback);
    cyRef.current.nodes(`#source`).style("background-color", "darkblue");
    cyRef.current.nodes(`#destination`).style("background-color", "#8b0000");
  }, [
    cyRef,
    containerRef,
    elementsRef,
    idRef,
    blockClickRef,
    nodeCallback,
    edgeCallback,
    setSelectedRelation,
    tab,
    unsavedChanges,
    storedRelationsEnabled,
  ]);
  useEffect(() => {
    loadCytoscape();
  }, [loadCytoscape]);
  const [isPreview, setIsPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const triples = elementsRef.current[tab]
      .filter((d) => !!(d.data as { relation?: string }).relation)
      .map(
        (d) =>
          d as {
            data: { relation: string; source: string; target: string };
          },
      )
      .map((d) => ({
        relation: d.data.relation,
        source: (
          elementsRef.current[tab].find((n) => n.data.id === d.data.source)
            ?.data as { node: string }
        )?.node,
        target: (
          elementsRef.current[tab].find((n) => n.data.id === d.data.target)
            ?.data as { node: string }
        )?.node,
      }));
    Promise.all(
      getShallowTreeByParentUid(previewUid).map(({ uid }) => deleteBlock(uid)),
    )
      .then(() => updateBlock({ uid: previewUid, open: true }))
      .then(() => {
        let order = 0;
        return triplesToBlocks({
          defaultPageTitle: "Any Page",
          toPage: (text, children) =>
            createBlock({
              node: { text, children, open: true },
              parentUid: previewUid,
              order: order++,
            }).then(() => Promise.resolve()),
          nodeFormatsByLabel,
        })(triples)();
      });
  }, [previewUid, tab, elementsRef, nodeFormatsByLabel]);

  const transformItem = (u: string) => {
    return (
      <div className="flex items-center">
        <div
          className="mr-2 h-4 w-4 select-none rounded-full"
          style={{ backgroundColor: nodes[u]?.color || "#000" }}
        />
        <span>{nodes[u]?.label}</span>
      </div>
    );
  };

  useEffect(() => {
    if (!label) {
      const relationEl = document.getElementById("relation-label");
      relationEl?.focus();
    }
  }, [label]);

  const isEditingRelationComplete = isRelationComplete({
    label,
    complement,
    source,
    destination,
  });

  return (
    <>
      <div className="mb-4 flex space-x-2">
        <Button
          className="select-none"
          onClick={() =>
            showBackWarning.current ? setBackWarningOpen(true) : back()
          }
          icon={"arrow-left"}
          text={"Back"}
          disabled={loading}
          outlined
        />
        <Button
          icon={"floppy-disk"}
          text={"Save"}
          intent={Intent.PRIMARY}
          disabled={loading || !hasChanges || !isEditingRelationComplete}
          className="select-none"
          onClick={() => {
            setLoading(true);
            setTimeout(
              () =>
                void (async () => {
                  const rootUid = editingRelationInfo.uid;
                  await setInputSetting({
                    blockUid: rootUid,
                    key: "source",
                    value: source,
                  });
                  await setInputSetting({
                    blockUid: rootUid,
                    key: "destination",
                    value: destination,
                    index: 1,
                  });
                  await setInputSetting({
                    blockUid: rootUid,
                    key: "complement",
                    value: complement,
                    index: 2,
                  });
                  await updateBlock({
                    uid: rootUid,
                    text: label,
                  });
                  const ifUid =
                    editingRelationInfo.children.find((t) =>
                      toFlexRegex("if").test(t.text),
                    )?.uid ||
                    (await createBlock({
                      node: { text: "If" },
                      parentUid: rootUid,
                      order: 3,
                    }));
                  saveCyToElementRef(tab);
                  const blocks = tabs
                    .map((t) => elementsRef.current[t])
                    .map((elements) => ({
                      text: "And",
                      children: elements
                        .filter((e) => e.data.id.includes("-"))
                        .map((e) => {
                          const { source, target, relation } = e.data as {
                            source: string;
                            target: string;
                            relation: string;
                          };
                          return {
                            text: (
                              elements.find((e) => e.data.id === source)
                                ?.data as {
                                node: string;
                              }
                            )?.node,
                            children: [
                              {
                                text: relation,
                                children: [
                                  {
                                    text: ["source", "destination"].includes(
                                      target,
                                    )
                                      ? target
                                      : (
                                          elements.find(
                                            (e) => e.data.id === target,
                                          )?.data as { node: string }
                                        )?.node,
                                  },
                                ],
                              },
                            ],
                          };
                        })
                        .concat([
                          {
                            text: "node positions",
                            children: elements
                              .filter(
                                (
                                  e,
                                ): e is {
                                  data: { id: string; node: unknown };
                                  position: { x: number; y: number };
                                } => Object.keys(e).includes("position"),
                              )
                              .map((e) => ({
                                text: e.data.id,
                                children: [
                                  { text: `${e.position.x} ${e.position.y}` },
                                ],
                              })),
                          },
                        ]),
                    }));
                  await Promise.all(
                    getShallowTreeByParentUid(ifUid).map(({ uid }) =>
                      deleteBlock(uid),
                    ),
                  );
                  await Promise.all(
                    blocks.map((block, order) =>
                      createBlock({ parentUid: ifUid, node: block, order }),
                    ),
                  );
                  refreshConfigTree();

                  const ifConditions = blocks.map((block) => {
                    const positionsChild = block.children.find(
                      (c) => c.text === "node positions",
                    );
                    const triples = block.children
                      .filter((c) => c.text !== "node positions")
                      .map(
                        (c) =>
                          [
                            c.text,
                            c.children[0].text,
                            c.children[0].children[0].text,
                          ] as [string, string, string],
                      );
                    const nodePositions = Object.fromEntries(
                      (positionsChild?.children ?? []).map((c) => [
                        c.text,
                        c.children[0].text,
                      ]),
                    );
                    return { triples, nodePositions };
                  });
                  setGlobalSetting([GLOBAL_KEYS.relations, rootUid], {
                    label,
                    source,
                    destination,
                    complement,
                    ifConditions,
                  });

                  setTimeout(back, 50);
                })(),
              1,
            );
          }}
        />
      </div>
      <Alert
        cancelButtonText={"Cancel"}
        confirmButtonText={"Confirm"}
        onConfirm={back}
        intent={Intent.WARNING}
        isOpen={backWarningOpen}
        onCancel={() => setBackWarningOpen(false)}
        className="bg-white"
      >
        <b>Warning:</b> You have unsaved changes. Are you sure you want to go
        back and discard these changes?
      </Alert>
      <ControlGroup className="flex space-x-2" fill={true}>
        <Label>
          Label
          <InputGroup
            id="relation-label"
            value={label}
            style={{ caretColor: "initial" }}
            onChange={(e) => {
              unsavedChanges();
              setLabel(e.target.value);
            }}
          />
        </Label>
        <Label>
          Complement
          <InputGroup
            value={complement}
            style={{ caretColor: "initial" }}
            onChange={(e) => {
              unsavedChanges();
              setComplement(e.target.value);
            }}
          />
        </Label>
        <Label>
          Source
          <MenuItemSelect
            activeItem={source}
            onItemSelect={(e) => {
              unsavedChanges();
              setSource(e);
              if (cyRef.current) {
                (cyRef.current.nodes("#source") as cytoscape.NodeSingular).data(
                  "node",
                  nodes[e]?.label,
                );
              }
            }}
            items={configuredNodeTypes}
            transformItem={transformItem}
          />
        </Label>
        <Label>
          Destination
          <MenuItemSelect
            activeItem={destination}
            onItemSelect={(e) => {
              unsavedChanges();
              setDestination(e);
              if (cyRef.current) {
                (
                  cyRef.current.nodes("#destination") as cytoscape.NodeSingular
                ).data("node", nodes[e]?.label);
              }
            }}
            items={configuredNodeTypes}
            transformItem={transformItem}
          />
        </Label>
      </ControlGroup>
      {!storedRelationsEnabled && (
        <>
          <Tabs
            selectedTabId={tab}
            onChange={(id) => {
              saveCyToElementRef(tab);
              setTab(id as number);
            }}
          >
            {tabs.map((i) => (
              <Tab key={i} id={i} title={i} />
            ))}
            <Button
              icon={"plus"}
              minimal
              disabled={loading}
              onClick={() => {
                const newId = (tabs.slice(-1)[0] || 0) + 1;
                saveCyToElementRef(tab);
                elementsRef.current.push([
                  {
                    data: { id: "source", node: initialSource },
                    position: {
                      x: 200,
                      y: 50,
                    },
                  },
                  {
                    data: { id: "destination", node: initialDestination },
                    position: {
                      x: 200,
                      y: 350,
                    },
                  },
                ]);
                setTabs([...tabs, newId]);
                setTab(newId);
                unsavedChanges();
              }}
            />
          </Tabs>
          <div className={"roamjs-discourse-edit-relations"}>
            <div
              tabIndex={-1}
              ref={containerRef}
              style={{ height: "100%", display: isPreview ? "none" : "block" }}
              onKeyDown={(e) => {
                if (editingRef.current) {
                  if (e.key === "Enter") {
                    editingRef.current.style("border-width", 0);
                    editingRef.current.unlock();
                    editingRef.current = undefined;
                  } else if (e.key === "Backspace") {
                    editingRef.current.data(
                      "node",
                      editingRef.current.data("node").slice(0, -1),
                    );
                  } else if (/\w/.test(e.key) && e.key.length === 1) {
                    editingRef.current.data(
                      "node",
                      `${editingRef.current.data("node")}${e.key}`,
                    );
                  } else if (e.key === " ") {
                    e.preventDefault();
                  }
                  unsavedChanges();
                }
              }}
            />
            {isPreview && (
              <div className={"roamjs-discourse-editor-preview"}>
                <RenderRoamBlock uid={previewUid} />
              </div>
            )}
            <Menu
              style={{
                position: "absolute",
                ...selectedRelation,
                zIndex: 1,
                background: "#eeeeee",
              }}
            >
              {translatorKeys
                .filter((k) => k !== selectedRelation.relation)
                .map((k) => (
                  <MenuItem
                    key={k}
                    text={k}
                    onMouseDown={() => (blockClickRef.current = true)}
                    onClick={(e: React.MouseEvent) => {
                      if (cyRef.current) {
                        blockClickRef.current = false;
                        (
                          cyRef.current.edges(
                            `#${selectedRelation.id}`,
                          ) as cytoscape.EdgeSingular
                        ).data("relation", k);
                        setSelectedRelation(DEFAULT_SELECTED_RELATION);
                        e.stopPropagation();
                      }
                    }}
                  />
                ))}
            </Menu>
            <div style={{ zIndex: 1, position: "absolute", top: 8, right: 8 }}>
              {tabs.length > 1 && (
                <Tooltip content={"Delete"}>
                  <Button
                    minimal
                    icon={"trash"}
                    disabled={loading}
                    onClick={() => {
                      const newTabs = tabs.filter((t) => t != tab);
                      setTabs(newTabs);
                      setTab(newTabs[0]);
                      unsavedChanges();
                    }}
                    style={{ marginRight: 8 }}
                  />
                </Tooltip>
              )}
              <Tooltip content={isPreview ? "Edit" : "Preview"}>
                <Button
                  minimal
                  icon={isPreview ? "edit" : "eye-open"}
                  onClick={() => {
                    if (!isPreview) {
                      saveCyToElementRef(tab);
                    }
                    setIsPreview(!isPreview);
                  }}
                  disabled={loading}
                  style={{ marginRight: 8 }}
                />
              </Tooltip>
              {!!getSetting("discourse-relation-copy") && (
                <Tooltip content={"Paste relation"}>
                  <Button
                    minimal
                    icon={"clipboard"}
                    disabled={loading}
                    style={{ marginRight: 8 }}
                    onClick={() => {
                      elementsRef.current[tab] = JSON.parse(
                        getSetting("discourse-relation-copy", "{}"),
                      ).map((n: { data: { id: string } }) =>
                        n.data.id === "source"
                          ? {
                              ...n,
                              data: {
                                ...n.data,
                                node: source,
                              },
                            }
                          : n.data.id === "destination"
                            ? {
                                ...n,
                                data: {
                                  ...n.data,
                                  node: destination,
                                },
                              }
                            : n,
                      );
                      loadCytoscape();
                    }}
                  />
                </Tooltip>
              )}
              <Tooltip content={"Copy relation"}>
                <Button
                  minimal
                  icon={"duplicate"}
                  disabled={loading}
                  onClick={() => {
                    saveCyToElementRef(tab);
                    void setSetting(
                      "discourse-relation-copy",
                      JSON.stringify(elementsRef.current[tab]),
                    ).catch(() => undefined);
                    renderToast({
                      id: "relation-copy",
                      content: "Copied relation",
                      intent: Intent.PRIMARY,
                    });
                  }}
                />
              </Tooltip>
            </div>
          </div>
        </>
      )}
      {loading && <Spinner size={SpinnerSize.SMALL} />}
    </>
  );
};
type Relation = {
  uid: string;
  text: string;
  source: string | undefined;
  destination: string | undefined;
};
type ImportedRelation = Relation & { importMeta: RelationSchemaImportMeta };

const formatImportedSource = (sourceNodeRid: string): string => {
  const { spaceUri } = ridToSpaceUriAndLocalId(sourceNodeRid);
  return spaceUri.startsWith(ROAM_URL_PREFIX)
    ? spaceUri.slice(ROAM_URL_PREFIX.length)
    : spaceUri;
};
const DiscourseRelationConfigPanel = ({
  uid,
  parentUid,
}: {
  uid: string;
  parentUid: string;
  defaultValue: unknown;
  title: string;
}) => {
  const refreshRelations = useCallback(
    (): Relation[] =>
      Object.entries(getGlobalSettings().Relations).map(([id, relation]) => ({
        uid: id,
        text: relation.label,
        source: relation.source,
        destination: relation.destination,
      })),
    [],
  );
  const { nodes, configuredNodeTypes } = useMemo(() => {
    const discourseNodes = getDiscourseNodes();
    const nodes = Object.fromEntries(
      discourseNodes.map((n) => {
        const color = formatHexColor(n.canvasSettings.color);
        return [n.type, { label: n.text, format: n.format, color }];
      }),
    );
    // TypeError: Iterator value * is not an entry object
    nodes["*"] = { label: "Any", format: ".+", color: "#000" };
    const configuredNodeTypes = getRelationEndpointNodeTypes(discourseNodes);
    return { nodes, configuredNodeTypes };
  }, []);
  const previewUid = useSubTree({ parentUid, key: "preview" }).uid;
  const [translatorKeys, setTranslatorKeys] = useState(getConditionLabels);
  const [relations, setRelations] = useState(refreshRelations);
  const [sort, setSort] = useState<RelationSort | null>(null);
  const [editingRelation, setEditingRelation] = useState("");
  const [newRelation, setNewRelation] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState<string | null>(
    null,
  );
  const shouldHideCanvasRelation = getStoredRelationsEnabled();
  const visibleRelations = useMemo(() => {
    if (!shouldHideCanvasRelation) {
      return relations;
    }
    // Deprecated: hide "canvas" relations; this will be removed in the future
    // when the pattern -> stored relation migration is complete.
    return relations.filter((relation) => relation.text !== "canvas");
  }, [relations, shouldHideCanvasRelation]);
  const sortedRelations = useMemo(
    () =>
      sort
        ? sortRelations({
            relations: visibleRelations,
            sort,
            labelsByType: nodes,
          })
        : visibleRelations,
    [nodes, sort, visibleRelations],
  );
  // Acceptance lives in block props, not in the relations state, so the split
  // below is recomputed on every render and accepting bumps this reducer to
  // trigger one.
  const [, refreshImportMeta] = useReducer((version: number) => version + 1, 0);
  const localRelations: Relation[] = [];
  const importedRelations: ImportedRelation[] = [];
  for (const rel of sortedRelations) {
    const importMeta = readRelationSchemaImportMeta(rel.uid);
    if (importMeta) importedRelations.push({ ...rel, importMeta });
    else localRelations.push(rel);
  }
  const editingRelationInfo = useMemo(
    () =>
      editingRelation ? getFullTreeByParentUid(editingRelation) : undefined,
    [editingRelation],
  );
  const onNewRelation = () => {
    createBlock({
      parentUid: uid,
      order: relations.length,
      node: { text: "" },
    }).then((relationUid) => {
      setRelations([
        ...relations,
        {
          text: "",
          uid: relationUid,
          source: "?",
          destination: "?",
        },
      ]);
      setNewRelation("");
      setEditingRelation(relationUid);
      posthog.capture("Discourse Relation: Created", {
        relationUid: relationUid,
      });
    });
  };

  const handleEdit = (rel: Relation) => {
    setEditingRelation(rel.uid);
  };

  const handleDelete = async (rel: Relation): Promise<void> => {
    await deleteRelationSchema(rel.uid);
    setRelations(refreshRelations());
  };
  const handleAcceptImported = (rel: Relation) => {
    void acceptImportedRelationSchema(rel.uid)
      .then(() => {
        posthog.capture("Discourse Relation: Accepted", {
          relationUid: rel.uid,
        });
        refreshImportMeta();
      })
      .catch((error: unknown) => {
        internalError({
          error,
          type: "Discourse Relation: Accept failed",
          userMessage: "Could not accept the imported relation.",
        });
      });
  };
  const handleDeleteImported = (rel: Relation) => {
    void getReifiedRelations()
      .then((reifiedRelations) => {
        const inUseCount = reifiedRelations.filter(
          (r) => r.hasSchema === rel.uid,
        ).length;
        if (inUseCount > 0) {
          renderToast({
            id: "discourse-relation-delete-blocked",
            intent: Intent.WARNING,
            content: `Cannot delete this imported relation: ${inUseCount} relation ${
              inUseCount === 1 ? "instance uses" : "instances use"
            } it in this graph.`,
          });
          setDeleteConfirmation(null);
          return;
        }
        return handleDelete(rel);
      })
      .catch((error: unknown) => {
        internalError({
          error,
          type: "Discourse Relation: Delete imported failed",
          userMessage: "Could not delete the imported relation.",
        });
      });
  };
  const handleDuplicate = (rel: Relation) => {
    const text = rel.text;
    const copyTree = getBasicTreeByParentUid(rel.uid);
    const stripUid = (n: RoamBasicNode[]): InputTextNode[] =>
      n.map((c) => ({
        text: c.text,
        children: stripUid(c.children),
      }));
    createBlock({
      parentUid: uid,
      order: relations.length,
      node: {
        text,
        children: stripUid(copyTree),
      },
    }).then((newUid) => {
      const originalRelation = getGlobalSettings().Relations[rel.uid];
      if (originalRelation) {
        setGlobalSetting([GLOBAL_KEYS.relations, newUid], {
          ...originalRelation,
          label: text,
        });
      }
      setTimeout(() => {
        refreshConfigTree();
        setRelations(refreshRelations());
      }, 50);
    });
  };
  const handleBack = () => {
    setEditingRelation("");
    setRelations(refreshRelations());
  };

  const handleSort = (column: RelationSortColumn): void => {
    setSort((currentSort) => getNextRelationSort({ currentSort, column }));
  };

  const renderSortableHeader = (
    label: string,
    column: RelationSortColumn,
  ): React.ReactElement => {
    const isActive = sort?.column === column;

    return (
      <SortableTableHeader
        label={label}
        direction={isActive ? sort.direction : null}
        onSort={() => handleSort(column)}
      />
    );
  };

  useEffect(() => {
    FocusStyleManager.onlyShowFocusOnTabs();
  }, []);

  if (editingRelationInfo)
    return (
      <div style={{ caretColor: "transparent" }}>
        <RelationEditPanel
          nodes={nodes}
          configuredNodeTypes={configuredNodeTypes}
          editingRelationInfo={editingRelationInfo}
          back={handleBack}
          translatorKeys={translatorKeys}
          previewUid={previewUid}
        />
      </div>
    );

  return (
    <div style={{ caretColor: "transparent" }}>
      <Button
        className="mb-4 select-none"
        onClick={onNewRelation}
        icon={"plus"}
        text={"Add relation"}
        intent={Intent.PRIMARY}
      />

      <HTMLTable striped interactive className="w-full cursor-none">
        <thead>
          <tr>
            {renderSortableHeader("Source", "source")}
            {renderSortableHeader("Relation", "relation")}
            {renderSortableHeader("Destination", "destination")}
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {localRelations.map((rel) => (
            <tr key={rel.uid} onClick={() => handleEdit(rel)}>
              <td style={{ verticalAlign: "middle" }}>
                {nodes[rel.source || ""]?.label}
              </td>
              <td style={{ verticalAlign: "middle" }}>{rel.text}</td>
              <td style={{ verticalAlign: "middle" }}>
                {nodes[rel.destination || ""]?.label}
              </td>
              <td>
                <Tooltip content="Edit" hoverOpenDelay={500}>
                  <Button icon="edit" minimal onClick={() => handleEdit(rel)} />
                </Tooltip>
                <Tooltip content="Duplicate" hoverOpenDelay={500}>
                  <Button
                    icon="duplicate"
                    minimal
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDuplicate(rel);
                    }}
                  />
                </Tooltip>
                <Tooltip content="Delete" hoverOpenDelay={500}>
                  <Button
                    icon="trash"
                    minimal
                    onClick={(e) => {
                      e.stopPropagation();
                      if (deleteConfirmation) setDeleteConfirmation(null);
                      else setDeleteConfirmation(rel.uid);
                    }}
                  />
                </Tooltip>
                <Button
                  children="Confirm"
                  intent={Intent.DANGER}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDelete(rel).catch((error: unknown) => {
                      internalError({
                        error,
                        type: "Discourse Relation: Delete failed",
                        userMessage: "Could not delete the relation.",
                      });
                    });
                  }}
                  className={`mx-1 ${
                    deleteConfirmation !== rel.uid ? "opacity-0" : ""
                  }`}
                />
                <Button
                  children="Cancel"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteConfirmation(null);
                  }}
                  className={`mx-1 ${
                    deleteConfirmation !== rel.uid ? "opacity-0" : ""
                  }`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </HTMLTable>
      {importedRelations.length > 0 && (
        <>
          <h4 className="mb-1 mt-6">Imported relations</h4>
          <p className="bp3-text-muted mb-2">
            Imported relations are read-only. Accept a relation to enable it for
            local use.
          </p>
          <HTMLTable striped className="w-full">
            <thead>
              <tr>
                {renderSortableHeader("Source", "source")}
                {renderSortableHeader("Relation", "relation")}
                {renderSortableHeader("Destination", "destination")}
                <th>From</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {importedRelations.map((rel) => {
                const isProvisional = rel.importMeta.status === "provisional";
                return (
                  <tr key={rel.uid}>
                    <td style={{ verticalAlign: "middle" }}>
                      {nodes[rel.source || ""]?.label}
                    </td>
                    <td style={{ verticalAlign: "middle" }}>{rel.text}</td>
                    <td style={{ verticalAlign: "middle" }}>
                      {nodes[rel.destination || ""]?.label}
                    </td>
                    <td style={{ verticalAlign: "middle" }}>
                      {formatImportedSource(
                        rel.importMeta.importedFrom.sourceNodeRid,
                      )}
                    </td>
                    <td style={{ verticalAlign: "middle" }}>
                      {isProvisional ? (
                        <Tag minimal intent={Intent.WARNING}>
                          Provisional
                        </Tag>
                      ) : (
                        <Tag minimal intent={Intent.SUCCESS}>
                          Accepted
                        </Tag>
                      )}
                    </td>
                    <td style={{ verticalAlign: "middle" }}>
                      <div className="flex items-center">
                        {deleteConfirmation === rel.uid ? (
                          <>
                            <Button
                              small
                              intent={Intent.DANGER}
                              onClick={() => handleDeleteImported(rel)}
                              className="mr-1"
                            >
                              Confirm
                            </Button>
                            <Button
                              small
                              onClick={() => setDeleteConfirmation(null)}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <>
                            {isProvisional && (
                              <Tooltip
                                content="Accepting enables this imported relation for local use and publishing"
                                hoverOpenDelay={500}
                              >
                                <Button
                                  text="Accept"
                                  intent={Intent.PRIMARY}
                                  minimal
                                  onClick={() => handleAcceptImported(rel)}
                                />
                              </Tooltip>
                            )}
                            <Tooltip content="Delete" hoverOpenDelay={500}>
                              <Button
                                icon="trash"
                                minimal
                                onClick={() => setDeleteConfirmation(rel.uid)}
                              />
                            </Tooltip>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </HTMLTable>
        </>
      )}
    </div>
  );
};

export default DiscourseRelationConfigPanel;
