import {
  createShapeId,
  Editor,
  isShapeId,
  TLImageShape,
  TLShape,
} from "tldraw";
import type { OnloadArgs } from "roamjs-components/types";
import calcCanvasNodeSizeAndImg from "~/utils/calcCanvasNodeSizeAndImg";
import { DISCOURSE_NODE_SHAPE_TYPE } from "./DiscourseNodeUtil";

const TEXT_SHAPE_TYPES = ["text", "geo", "note"];

// Text, geo and note store rich text since tldraw 3.10; each util knows its plain text.
export const getShapeText = ({
  editor,
  shape,
}: {
  editor: Editor;
  shape: TLShape;
}): string => editor.getShapeUtil(shape).getText(shape) ?? "";

export const isConvertibleShape = ({
  editor,
  shape,
}: {
  editor: Editor;
  shape?: TLShape | null;
}): boolean => {
  if (!shape || shape.isLocked) return false;
  if (shape.type === "image") return true;
  if (!TEXT_SHAPE_TYPES.includes(shape.type)) return false;
  // Geo and note shapes convert only when they carry text.
  return shape.type === "text" || !!getShapeText({ editor, shape }).trim();
};

export const uploadImageShapeToRoam = async ({
  editor,
  shape,
}: {
  editor: Editor;
  shape: TLImageShape;
}): Promise<string | undefined> => {
  const { assetId } = shape.props;
  if (!assetId) return undefined;
  const asset = editor.getAsset(assetId);
  if (!asset || !asset.props.src) return undefined;
  // Dropped and pasted files are already uploaded to Roam by the canvas handlers
  if (asset.props.src.startsWith("https:")) return asset.props.src;
  const file = await fetch(asset.props.src)
    .then((r) => r.arrayBuffer())
    .then((buf) => new File([buf], shape.id));
  return window.roamAlphaAPI.util.uploadFile({ file });
};

export const replaceShapeWithDiscourseNode = async ({
  editor,
  extensionAPI,
  shape,
  nodeType,
  text,
  uid,
}: {
  editor: Editor;
  extensionAPI: OnloadArgs["extensionAPI"];
  shape: TLShape;
  nodeType: string;
  text: string;
  uid: string;
}): Promise<void> => {
  // Size before deleting so a failed key-image query leaves the source shape in place
  const { h, w, imageUrl } = await calcCanvasNodeSizeAndImg({
    nodeText: text,
    extensionAPI,
    nodeType,
    uid,
    useLocalQuery: true,
  });
  // The caller's shape is a snapshot taken before the dialog, so read the record again
  // here, after the last await, to place the node from one consistent revision.
  const current = editor.getShape(shape.id);
  const { x, y, parentId } = current ?? shape;
  const pagePoint = current
    ? editor.getShapePageTransform(current.id).point()
    : { x, y };
  editor.deleteShapes([shape.id]);
  // Deleting a child of a two-shape group dissolves that group, so re-check the parent.
  const keepsParent = isShapeId(parentId) && !!editor.getShape(parentId);
  editor.createShapes([
    {
      type: DISCOURSE_NODE_SHAPE_TYPE,
      id: createShapeId(),
      props: {
        uid,
        title: text,
        h,
        w,
        imageUrl,
        fontFamily: "sans",
        size: "s",
        nodeTypeId: nodeType,
      },
      // x/y are parent-relative; without parentId tldraw reads them as page coordinates.
      ...(keepsParent
        ? { parentId, x, y }
        : { x: pagePoint.x, y: pagePoint.y }),
    },
  ]);
};
