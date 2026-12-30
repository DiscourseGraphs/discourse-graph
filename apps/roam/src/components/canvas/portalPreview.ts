import { colord } from "colord";
import {
  Box,
  Editor,
  TLDefaultColorStyle,
  TLImageShape,
  TLPageId,
  TLParentId,
  TLShape,
  TLShapeId,
} from "tldraw";
import { extractContentFromTitle } from "@repo/database/lib/extractContentFromTitle";
import getPleasingColors from "@repo/utils/getPleasingColors";
import { getDiscourseNodeColors } from "~/utils/getDiscourseNodeColors";
import { getShapeText } from "./convertShapeToDiscourseNode";
import {
  COLOR_PALETTE,
  getDiscourseNodeTypeId,
  isDiscourseNodeShape,
} from "./DiscourseNodeUtil";
import { getPortalTargetId, getPortalTitle } from "./nestedPages";
import { discourseContext } from "./Tldraw";

const MIN_LABEL_CHARS = 4;

export type PreviewBox = {
  id: TLShapeId;
  /** The part of the shape that shows, which a frame can cut down. */
  bounds: Box;
  /** The whole shape, which sets the size of its image. */
  fullBounds: Box;
  label: string;
  fill: string;
  stroke: string;
  textColor: string;
  imageUrl?: string;
  crop?: TLImageShape["props"]["crop"];
};

const getPreviewContent = (
  editor: Editor,
  shape: TLShape,
): Omit<PreviewBox, "id" | "bounds" | "fullBounds"> => {
  const outline = {
    fill: "none",
    stroke: COLOR_PALETTE.grey,
    textColor: COLOR_PALETTE.black,
  };
  if (isDiscourseNodeShape(shape)) {
    const nodeType = getDiscourseNodeTypeId({ shape });
    const node = discourseContext.nodes[nodeType];
    // The node card hides a stored image when this setting is off.
    const showsKeyImage = node?.canvasSettings["key-image"] === "true";
    const { backgroundColor, textColor } = getDiscourseNodeColors({
      nodeType,
      discourseNodes: Object.values(discourseContext.nodes),
    });
    return {
      label: extractContentFromTitle(node?.format ?? "", shape.props.title),
      fill: backgroundColor,
      stroke: backgroundColor,
      textColor,
      imageUrl: showsKeyImage ? shape.props.imageUrl : undefined,
    };
  }
  if (shape.type === "geo" || shape.type === "note") {
    const { color } = shape.props as { color: TLDefaultColorStyle };
    const { background, border, text } = getPleasingColors(
      colord(COLOR_PALETTE[color]),
    );
    return {
      label: getPortalTargetId(shape)
        ? getPortalTitle(editor, shape)
        : getShapeText(shape),
      fill: background,
      stroke: border,
      textColor: text,
    };
  }
  if (shape.type === "image") {
    const { assetId, crop } = shape.props as TLImageShape["props"];
    const src = assetId && editor.getAsset(assetId)?.props.src;
    return { label: "", ...outline, imageUrl: src || undefined, crop };
  }
  if (shape.type === "frame") {
    return { label: (shape.props as { name: string }).name, ...outline };
  }
  return {
    label: getShapeText(shape),
    ...outline,
    ...(shape.type === "text" && { stroke: "none" }),
  };
};

// Depth-first, so boxes are drawn in the target page's own stacking order.
const getShapesInDrawOrder = (
  editor: Editor,
  parentId: TLParentId,
): TLShape[] =>
  editor.getSortedChildIdsForParent(parentId).flatMap((id) => {
    const shape = editor.getShape(id);
    return shape ? [shape, ...getShapesInDrawOrder(editor, id)] : [];
  });

export const fitBounds = ({
  content,
  container,
}: {
  content: Box;
  container: Box;
}): { scale: number; x: number; y: number } => {
  const scale = Math.min(container.w / content.w, container.h / content.h);
  return {
    scale,
    x: container.midX - content.midX * scale,
    y: container.midY - content.midY * scale,
  };
};

/** One box per shape on the page, scaled to fit the container. */
export const getPreviewBoxes = ({
  editor,
  pageId,
  container,
}: {
  editor: Editor;
  pageId: TLPageId;
  container: Box;
}): PreviewBox[] => {
  const boxes = getShapesInDrawOrder(editor, pageId).flatMap((shape) => {
    const bounds = editor.getShapeMaskedPageBounds(shape.id);
    const fullBounds = editor.getShapePageBounds(shape.id);
    // Relations have their own shape types, but share `bend` with arrows.
    if (shape.type === "group" || "bend" in shape.props) return [];
    if (!bounds?.w || !bounds.h || !fullBounds) return [];
    const content = getPreviewContent(editor, shape);
    return [{ id: shape.id, bounds, fullBounds, ...content }];
  });
  if (!boxes.length) return [];

  const content = Box.Common(boxes.map((box) => box.bounds));
  const { scale, x, y } = fitBounds({ content, container });
  const toContainer = (box: Box): Box =>
    new Box(x + box.x * scale, y + box.y * scale, box.w * scale, box.h * scale);
  return boxes.map((box) => ({
    ...box,
    bounds: toContainer(box.bounds),
    fullBounds: toContainer(box.fullBounds),
  }));
};

/** Lines of `text` that fit, or none when too few characters would show. */
export const wrapLabel = ({
  text,
  maxChars,
  maxLines,
}: {
  text: string;
  maxChars: number;
  maxLines: number;
}): string[] => {
  if (!text || maxChars < MIN_LABEL_CHARS || maxLines < 1) return [];
  const lines = text.split(/\s+/).reduce<string[]>((acc, word) => {
    const extended = `${acc[acc.length - 1]} ${word}`;
    return acc.length && extended.length <= maxChars
      ? [...acc.slice(0, -1), extended]
      : [...acc, word];
  }, []);
  return lines.slice(0, maxLines).map((line, i) => {
    const isCutOff = i === maxLines - 1 && lines.length > maxLines;
    return isCutOff || line.length > maxChars
      ? `${line.slice(0, maxChars - 1)}…`
      : line;
  });
};
