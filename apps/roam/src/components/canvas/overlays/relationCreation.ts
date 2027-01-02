import {
  DefaultColorThemePalette,
  Editor,
  TLShapeId,
  createShapeId,
} from "tldraw";
import {
  BaseDiscourseRelationUtil,
  DISCOURSE_RELATION_SHAPE_TYPE,
  DiscourseRelationShape,
  getRelationColor,
} from "~/components/canvas/DiscourseRelationShape/DiscourseRelationUtil";
import { createOrUpdateArrowBinding } from "~/components/canvas/DiscourseRelationShape/helpers";
import { getDiscourseNodeTypeId } from "~/components/canvas/DiscourseNodeUtil";
import {
  getCreatableRelations,
  isDiscourseNodeShape,
} from "~/components/canvas/canvasUtils";
import { checkConnectionType } from "~/utils/findRelationForPair";
import { isRelationDrawable } from "~/components/canvas/relationReload";
import type { DiscourseRelation } from "~/utils/getDiscourseRelations";
import { isRelationComplete } from "~/utils/isRelationComplete";

type RelationTypeOption = {
  id: string;
  label: string;
  // The other reading, shown to tell apart rows whose labels collide.
  complement: string;
  hasLabelCollision: boolean;
  color: string;
};

type DirectionalRelation = Pick<
  DiscourseRelation,
  "label" | "complement" | "source" | "destination"
>;

export const getDirectionalRelationLabel = ({
  relation,
  sourceNodeType,
  targetNodeType,
}: {
  relation: DirectionalRelation;
  sourceNodeType: string;
  targetNodeType: string;
}): string => {
  const { isReverse } = checkConnectionType(
    relation,
    sourceNodeType,
    targetNodeType,
  );
  return isReverse && relation.complement
    ? relation.complement
    : relation.label;
};

export const persistRelationArrow = async ({
  editor,
  arrow,
  targetId,
}: {
  editor: Editor;
  arrow: DiscourseRelationShape;
  targetId: TLShapeId;
}): Promise<void> => {
  const util = editor.getShapeUtil(arrow);
  if (
    util instanceof BaseDiscourseRelationUtil &&
    "handleCreateRelationsInRoam" in util
  ) {
    type UtilWithRoamPersistence = BaseDiscourseRelationUtil & {
      handleCreateRelationsInRoam: (args: {
        arrow: DiscourseRelationShape;
        targetId: TLShapeId;
      }) => Promise<void>;
    };
    await (util as UtilWithRoamPersistence).handleCreateRelationsInRoam({
      arrow,
      targetId,
    });
  }
};

export const getValidRelationTypesBetween = (
  editor: Editor,
  startId: TLShapeId,
  endId: TLShapeId,
): RelationTypeOption[] => {
  const startNode = editor.getShape(startId);
  const endNode = editor.getShape(endId);
  if (!startNode || !endNode) return [];
  if (
    !isDiscourseNodeShape(editor, startNode) ||
    !isDiscourseNodeShape(editor, endNode)
  )
    return [];

  const startNodeType = getDiscourseNodeTypeId({ shape: startNode });
  const endNodeType = getDiscourseNodeTypeId({ shape: endNode });

  const colorPalette = DefaultColorThemePalette.lightMode;
  const validTypes: RelationTypeOption[] = [];
  const seenTypes = new Set<string>();

  for (const relation of getCreatableRelations()) {
    if (!isRelationComplete(relation)) continue;
    // Picking an unregistered shape type would throw; it becomes drawable after a reload.
    if (!isRelationDrawable(editor, relation.id)) continue;
    const { isDirect, isReverse } = checkConnectionType(
      relation,
      startNodeType,
      endNodeType,
    );
    if (!isDirect && !isReverse) continue;

    const label = getDirectionalRelationLabel({
      relation,
      sourceNodeType: startNodeType,
      targetNodeType: endNodeType,
    });
    const complement = isReverse ? relation.label : relation.complement;
    // One row per type and reading; same-label types with different complements stay separate.
    const key = JSON.stringify([label, complement]);
    if (seenTypes.has(key)) continue;
    seenTypes.add(key);

    const hexColor =
      colorPalette[getRelationColor(relation.label)]?.solid ?? "#333";
    validTypes.push({
      id: relation.id,
      label,
      complement,
      hasLabelCollision: false,
      color: hexColor,
    });
  }

  const labelCounts = new Map<string, number>();
  validTypes.forEach((t) =>
    labelCounts.set(t.label, (labelCounts.get(t.label) ?? 0) + 1),
  );
  return validTypes.map((t) => ({
    ...t,
    hasLabelCollision: (labelCounts.get(t.label) ?? 0) > 1,
  }));
};

export const createDefaultRelationBetweenNodes = async ({
  editor,
  relationId,
  sourceId,
  targetId,
}: {
  editor: Editor;
  relationId: string;
  sourceId: TLShapeId;
  targetId: TLShapeId;
}): Promise<TLShapeId | null> => {
  const selectedRelation = getCreatableRelations().find(
    (r) => r.id === relationId,
  );
  if (!selectedRelation) return null;

  const sourceNode = editor.getShape(sourceId);
  const targetNode = editor.getShape(targetId);
  if (
    !sourceNode ||
    !targetNode ||
    !isDiscourseNodeShape(editor, sourceNode) ||
    !isDiscourseNodeShape(editor, targetNode)
  )
    return null;
  const label = getDirectionalRelationLabel({
    relation: selectedRelation,
    sourceNodeType: getDiscourseNodeTypeId({ shape: sourceNode }),
    targetNodeType: getDiscourseNodeTypeId({ shape: targetNode }),
  });

  const sourceBounds = editor.getShapePageBounds(sourceId);
  if (!sourceBounds) return null;

  const color = getRelationColor(selectedRelation.label);
  const arrowId = createShapeId();
  editor.createShape<DiscourseRelationShape>({
    id: arrowId,
    type: DISCOURSE_RELATION_SHAPE_TYPE,
    x: sourceBounds.midX,
    y: sourceBounds.midY,
    props: {
      color,
      labelColor: color,
      text: label,
      relationTypeId: relationId,
      dash: "draw",
      size: "m",
      fill: "none",
      bend: 0,
      start: { x: 0, y: 0 },
      end: { x: 0, y: 0 },
      arrowheadStart: "none",
      arrowheadEnd: "arrow",
      labelPosition: 0.5,
      font: "draw",
      scale: 1,
    },
  });

  const newArrow = editor.getShape<DiscourseRelationShape>(arrowId);
  if (!newArrow) return null;

  createOrUpdateArrowBinding(editor, newArrow, sourceId, {
    terminal: "start",
    normalizedAnchor: { x: 0.5, y: 0.5 },
    isPrecise: false,
    isExact: false,
  });
  createOrUpdateArrowBinding(editor, newArrow, targetId, {
    terminal: "end",
    normalizedAnchor: { x: 0.5, y: 0.5 },
    isPrecise: false,
    isExact: false,
  });

  editor.select(arrowId);

  await persistRelationArrow({ editor, arrow: newArrow, targetId });

  // handleCreateRelationsInRoam deletes the new arrow if it rejects the
  // conversion, so a surviving shape means the relation was persisted.
  return editor.getShape(arrowId) ? arrowId : null;
};
