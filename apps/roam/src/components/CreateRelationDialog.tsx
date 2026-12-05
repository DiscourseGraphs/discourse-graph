import { useRelationSchemaRevision } from "~/utils/relationSchemaChanges";
import React, { useState, useMemo, useRef } from "react";
import { Dialog, Classes, Label, Button, Callout } from "@blueprintjs/core";
import renderOverlay from "roamjs-components/util/renderOverlay";
import { render as renderToast } from "roamjs-components/components/Toast";
import MenuItemSelect from "roamjs-components/components/MenuItemSelect";
import AutocompleteInput from "roamjs-components/components/AutocompleteInput";
import getPageTitleByPageUid from "roamjs-components/queries/getPageTitleByPageUid";
import getDiscourseRelations, {
  type DiscourseRelation,
} from "~/utils/getDiscourseRelations";
import { excludeProvisionalRelationSchemas } from "~/utils/relationSchemaAcceptance";
import { createReifiedRelation } from "~/utils/createReifiedBlock";
import { getStoredRelationsEnabled } from "~/utils/storedRelations";
import findDiscourseNode from "~/utils/findDiscourseNode";
import { getDiscourseNodeFormatInnerExpression } from "@repo/database/lib/getDiscourseNodeFormatExpression";
import type { DiscourseNode } from "~/utils/getDiscourseNodes";
import type { Result } from "~/utils/types";
import internalError from "~/utils/internalError";
import getDiscourseNodes from "~/utils/getDiscourseNodes";
import posthog from "posthog-js";
import { refreshDiscourseContextsForMutatedUids } from "~/utils/discourseContextMutationRefresh";

export type CreateRelationDialogProps = {
  // `renderOverlay` replaces `onClose` with its own zero-argument wrapper, so a
  // create result can only reach callers through a separate prop.
  onClose?: () => void;
  onCreated?: () => void;
  sourceNodeUid: string;
};

type RelWithDirection = DiscourseRelation & {
  forward: boolean;
};

type RelationMatch =
  | { relation: RelWithDirection; ambiguity?: string }
  | { relation: null; error?: string };

type ExtendedCreateRelationDialogProps = CreateRelationDialogProps & {
  relData: RelWithDirection[];
  sourceNodeTitle: string;
  selectedSourceType: DiscourseNode;
};

const CreateRelationDialog = ({
  onClose,
  onCreated,
  sourceNodeUid,
  relData,
  sourceNodeTitle,
  selectedSourceType,
}: ExtendedCreateRelationDialogProps) => {
  const discourseNodes = useMemo(() => getDiscourseNodes(), []);
  const nodesById = Object.fromEntries(discourseNodes.map((n) => [n.type, n]));
  const relDataByTag = useMemo(() => {
    const byTag: Record<string, RelWithDirection[]> = {};
    for (const rel of relData) {
      const useLabel = rel.forward ? rel.label : rel.complement;
      if (byTag[useLabel] === undefined) byTag[useLabel] = [rel];
      else byTag[useLabel].push(rel);
    }
    return byTag;
  }, [relData]);

  const relKeys = Object.keys(relDataByTag);
  const [selectedRelationName, setSelectedRelationName] = useState(relKeys[0]);
  const [selectedTargetText, setSelectedTargetText] = useState("");
  const [selectedTargetUid, setSelectedTargetUid] = useState("");
  const pageUidByTitle = useMemo(
    () =>
      Object.fromEntries(
        window.roamAlphaAPI.data.fast.q(
          "[:find ?t ?u :where [?p :node/title ?t] [?p :block/uid ?u]]",
        ) as [string, string][],
      ),
    [],
  );
  const allPages = useMemo(
    () =>
      Object.entries(pageUidByTitle).map(
        ([text, uid]): Result => ({ uid, text }),
      ),
    [pageUidByTitle],
  );
  const getFilteredPageNames = (
    selectedRelationName: string,
  ): Record<string, string> => {
    if (!relDataByTag[selectedRelationName]?.length) return {};
    const formats = relDataByTag[selectedRelationName].map((rel) =>
      getDiscourseNodeFormatInnerExpression(
        nodesById[rel.forward ? rel.destination : rel.source].format,
      ),
    );
    const re = RegExp(`^(${formats.join(")|(")})$`, "s");
    return Object.fromEntries(
      allPages.filter(({ text }) => text.match(re)).map((r) => [r.text, r.uid]),
    );
  };
  const [pageOptions, setPageOptions] = useState<Record<string, string>>(
    getFilteredPageNames(relKeys[0]),
  );

  const reportedErrors = useRef(new Set<string>());
  const reportOnce = (error: string): void => {
    if (reportedErrors.current.has(error)) return;
    reportedErrors.current.add(error);
    internalError({ type: "Create Relation dialog", error });
  };

  // AutocompleteInput calls this through setResult on every keystroke, so it
  // returns errors for its callers to report once instead of reporting them.
  const identifyRelationMatch = (targetText: string): RelationMatch => {
    if (targetText.length === 0) return { relation: null };
    const targetUid = pageOptions[targetText];
    if (targetUid === undefined) return { relation: null };
    const selectedTargetType = findDiscourseNode({
      uid: targetUid,
      title: targetText,
      nodes: discourseNodes,
    });
    if (selectedTargetType === false) {
      // should not happen at this point, since the pattern was vetted at input.
      return { relation: null, error: "Could not identify node downstream" };
    }
    const candidateRelations = relDataByTag[selectedRelationName].filter(
      (rel) => {
        if (rel.forward) {
          return (
            rel.source === selectedSourceType.type &&
            rel.destination === selectedTargetType.type
          );
        } else {
          return (
            rel.source === selectedTargetType.type &&
            rel.destination === selectedSourceType.type
          );
        }
      },
    );
    if (candidateRelations.length === 0) {
      // also should not happen
      return { relation: null, error: "Could not find the relation" };
    }
    // Candidates that share an id are one relation: it has one entry per set
    // of triples, and a symmetric relation matches in both directions.
    if (new Set(candidateRelations.map((r) => r.id)).size > 1) {
      const setOfRels = new Set(
        candidateRelations.map((r) => (r.forward ? r.id : `-${r.id}`)),
      );
      return {
        relation: candidateRelations[0],
        ambiguity: `Too many relations between ${selectedTargetType.type} and ${selectedSourceType.type}: ${[...setOfRels].join(",")}`,
      };
    }
    return { relation: candidateRelations[0] };
  };

  const onCreate = async (): Promise<{
    created: boolean;
    isAmbiguous?: boolean;
  }> => {
    if (selectedTargetUid === "") return { created: false };
    const match = identifyRelationMatch(selectedTargetText);
    if (match.relation === null) {
      if (match.error !== undefined) reportOnce(match.error);
      return { created: false };
    }
    const { relation, ambiguity } = match;
    if (ambiguity !== undefined)
      internalError({
        type: "Create Relation dialog",
        error: ambiguity,
        sendEmail: false,
      });
    const sourceUid = relation.forward ? sourceNodeUid : selectedTargetUid;
    const destinationUid = relation.forward ? selectedTargetUid : sourceNodeUid;
    const result = await createReifiedRelation({
      relationBlockUid: relation.id,
      sourceUid,
      destinationUid,
    });
    if (result === undefined) return { created: false };
    refreshDiscourseContextsForMutatedUids({
      uids: [sourceNodeUid, selectedTargetUid],
    });
    return { created: true, isAmbiguous: ambiguity !== undefined };
  };

  const onCreateSync = (): void => {
    posthog.capture("Create Relation Dialog: Create Triggered", {
      relationName: selectedRelationName,
      hasTarget: !!selectedTargetUid,
    });
    onCreate()
      .then(({ created, isAmbiguous }) => {
        if (created) {
          renderToast({
            id: `discourse-relation-created-${Date.now()}`,
            intent: "success",
            timeout: 10000,
            content: (
              <span>
                Created relation
                {isAmbiguous &&
                  `. More than one relation type named "${selectedRelationName}" connects these node types, so one of them was used.`}
              </span>
            ),
          });
          onCreated?.();
        } else {
          renderToast({
            id: `discourse-relation-error-${Date.now()}`,
            intent: "warning",
            content: <span>Failed to create relation</span>,
          });
        }
        onClose?.();
      })
      .catch(() => {
        renderToast({
          id: `discourse-relation-error-${Date.now()}`,
          intent: "danger",
          content: <span>Failed to create relation</span>,
        });
        onClose?.();
      });
  };

  const changeRelationType = (relName: string): void => {
    setSelectedRelationName(relName);
    const newPageOptions = getFilteredPageNames(relName);
    setPageOptions(newPageOptions);
    if (
      selectedTargetUid !== "" &&
      (selectedTargetText.length === 0 ||
        newPageOptions[selectedTargetText] === undefined)
    ) {
      setSelectedTargetText("");
      setSelectedTargetUid("");
    }
  };

  const setResult = (text: string): void => {
    setSelectedTargetText(text);
    const match = identifyRelationMatch(text);
    if (match.relation === null) {
      if (match.error !== undefined) reportOnce(match.error);
      setSelectedTargetUid("");
    } else {
      setSelectedTargetUid(pageOptions[text]);
    }
  };

  return (
    <Dialog
      isOpen={true}
      onClose={onClose}
      autoFocus={false}
      className="roamjs-canvas-dialog"
    >
      <div className={Classes.DIALOG_BODY}>
        <Callout
          intent="primary"
          className="invert-icon mb-4"
          title="Create relation"
          icon="plus"
        />
        <div className="flex flex-col gap-4">
          <div>{sourceNodeTitle}</div>

          <div>
            <Label>
              <MenuItemSelect
                items={relKeys}
                activeItem={selectedRelationName}
                onItemSelect={changeRelationType}
                className="w-full"
              />
            </Label>
          </div>
          <div className="make-popover-full-width">
            <AutocompleteInput
              value={selectedTargetText}
              setValue={setResult}
              onBlur={setResult}
              placeholder={"Search for a page..."}
              options={Object.keys(pageOptions)}
            />
          </div>
        </div>
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button minimal onClick={onClose}>
            Cancel
          </Button>
          <Button
            intent="primary"
            onClick={onCreateSync}
            disabled={selectedTargetUid === ""}
          >
            Create
          </Button>
        </div>
      </div>
    </Dialog>
  );
};

const prepareRelData = (
  targetNodeUid: string,
  nodeTitle?: string,
): RelWithDirection[] => {
  nodeTitle = nodeTitle || getPageTitleByPageUid(targetNodeUid).trim();
  const discourseNodeSchemas = getDiscourseNodes();
  const relations = excludeProvisionalRelationSchemas(getDiscourseRelations());
  const nodeSchema = findDiscourseNode({
    uid: targetNodeUid,
    title: nodeTitle,
    nodes: discourseNodeSchemas,
  });
  if (!nodeSchema) {
    // should not happen at this point, since the pattern was vetted at input.
    internalError({
      error: "Could not identify node downstream",
      type: "Create Relation dialog",
    });
    return [];
  }
  // note the same relation could be used in both directions
  const availableForwardRelations = relations.filter(
    (rel) => rel.source === nodeSchema.type,
  );
  const availableReverseRelations = relations.filter(
    (rel) => rel.destination === nodeSchema.type,
  );
  const availableRelations: RelWithDirection[] = [
    ...availableForwardRelations.map((rel) => ({
      ...rel,
      forward: true,
    })),
    ...availableReverseRelations.map((rel) => ({
      ...rel,
      forward: false,
    })),
  ];
  return availableRelations;
};

const extendProps = ({
  sourceNodeUid,
  onClose,
  onCreated,
}: CreateRelationDialogProps): ExtendedCreateRelationDialogProps | null => {
  const nodeTitle = getPageTitleByPageUid(sourceNodeUid).trim();
  const relData = prepareRelData(sourceNodeUid, nodeTitle);
  const selectedSourceType = findDiscourseNode({
    uid: sourceNodeUid,
    title: nodeTitle,
  });
  if (selectedSourceType === false) {
    // should not happen
    throw new Error("Could not identify type of node");
  }
  if (relData.length === 0) {
    return null;
  }
  return {
    sourceNodeUid,
    onClose,
    onCreated,
    relData,
    sourceNodeTitle: nodeTitle,
    selectedSourceType,
  };
};

export const renderCreateRelationDialog = (
  props: CreateRelationDialogProps | ExtendedCreateRelationDialogProps | null,
): void => {
  if (props === null) return;
  const { sourceNodeUid } = props;
  if ((props as ExtendedCreateRelationDialogProps).relData === undefined) {
    try {
      props = extendProps(props);
    } catch (e) {
      renderToast({
        id: `discourse-relation-error-${Date.now()}`,
        intent: "danger",
        content: <span>{(e as Error).message}</span>,
      });
      return;
    }
  }
  if (props === null) {
    renderToast({
      id: `discourse-relation-error-${Date.now()}`,
      intent: "warning",
      content: <span>No relation exists for {sourceNodeUid}</span>,
    });
  } else {
    renderOverlay({
      Overlay: CreateRelationDialog,
      props: props as ExtendedCreateRelationDialogProps,
    });
  }
};

export const CreateRelationButton = (
  props: CreateRelationDialogProps & { fill?: boolean },
): React.JSX.Element | null => {
  useRelationSchemaRevision();
  const { fill = false, ...relationProps } = props;
  const storedRelationsEnabled = getStoredRelationsEnabled();
  if (!storedRelationsEnabled) return null;
  let extProps: ExtendedCreateRelationDialogProps | null = null;
  try {
    extProps = extendProps(relationProps);
  } catch {
    // the node's type was not identified. Swallow silently.
  }
  return (
    <Button
      className="m-0"
      minimal
      outlined
      fill={fill}
      text="Add relation"
      disabled={extProps === null}
      onClick={() => {
        // A schema may have been accepted since this button last rendered.
        renderCreateRelationDialog(relationProps);
      }}
    />
  );
};
