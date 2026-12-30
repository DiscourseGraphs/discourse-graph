import React from "react";
import { colord } from "colord";
import {
  Box,
  defaultShapeUtils,
  Editor,
  GeoShapeUtil,
  Group2d,
  HTMLContainer,
  Rectangle2d,
  stopEventPropagation,
  SvgExportContext,
  TLGeoShape,
  track,
} from "tldraw";
import getPleasingColors, {
  type PleasingColorScheme,
} from "@repo/utils/getPleasingColors";
import {
  COLOR_PALETTE,
  DEFAULT_STYLE_PROPS,
  getDataUriFromUrl,
} from "~/components/canvas/DiscourseNodeUtil";
import { enterPage, getPortalTargetId, getPortalTitle } from "./nestedPages";
import { getPreviewBoxes, PreviewBox, wrapLabel } from "./portalPreview";

// Matches `h-10` on the title bar button.
const HEADER_HEIGHT = 40;
const PADDING = 8;
const CORNER_RADIUS = 8;
// Average glyph width of the label font, relative to its size.
const CHAR_WIDTH = 0.55;
const LINE_HEIGHT = 1.2;
const UNCROPPED = { topLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 1 } };

type PortalView = {
  width: number;
  height: number;
  title: string;
  colors: PleasingColorScheme;
  boxes: PreviewBox[];
};

const getPortalView = (editor: Editor, shape: TLGeoShape): PortalView => {
  const { w, h } = editor.getShapeGeometry(shape).bounds;
  const targetId = getPortalTargetId(shape);
  const container = new Box(
    PADDING,
    HEADER_HEIGHT + PADDING,
    Math.max(0, w - PADDING * 2),
    Math.max(0, h - HEADER_HEIGHT - PADDING * 2),
  );
  return {
    width: w,
    height: h,
    title: getPortalTitle(editor, shape),
    colors: getPleasingColors(colord(COLOR_PALETTE[shape.props.color])),
    boxes: targetId
      ? getPreviewBoxes({ editor, pageId: targetId, container })
      : [],
  };
};

const PreviewBoxSvg = ({ box }: { box: PreviewBox }): JSX.Element => {
  const { x, y, w, h } = box.bounds;
  const fontSize = Math.min(11, Math.max(6, h * 0.3));
  const lineHeight = fontSize * LINE_HEIGHT;
  const lines = wrapLabel({
    text: box.label,
    maxChars: Math.floor(w / (fontSize * CHAR_WIDTH)),
    // One line keeps the image visible.
    maxLines: box.imageUrl ? 1 : Math.floor(h / lineHeight),
  });
  const labelY = box.imageUrl ? h - lineHeight : 0;
  const { fullBounds } = box;
  const { topLeft, bottomRight } = box.crop ?? UNCROPPED;
  const imageWidth = fullBounds.w / (bottomRight.x - topLeft.x);
  const imageHeight = fullBounds.h / (bottomRight.y - topLeft.y);
  return (
    // Clips an image that is cropped or partly hidden by a frame. tldrawStyles
    // makes every canvas svg overflow.
    <svg x={x} y={y} width={w} height={h} style={{ overflow: "hidden" }}>
      <rect width={w} height={h} rx={2} fill={box.fill} stroke={box.stroke} />
      {box.imageUrl && (
        <image
          href={box.imageUrl}
          x={fullBounds.x - x - topLeft.x * imageWidth}
          y={fullBounds.y - y - topLeft.y * imageHeight}
          width={imageWidth}
          height={imageHeight}
        />
      )}
      {box.imageUrl && lines.length > 0 && (
        <rect y={labelY} width={w} height={lineHeight} fill={box.fill} />
      )}
      {lines.map((line, i) => (
        <text
          key={i}
          x={2}
          y={labelY + i * lineHeight + fontSize}
          fontSize={fontSize}
          fill={box.textColor}
        >
          {line}
        </text>
      ))}
    </svg>
  );
};

// The canvas and exports both draw this, so they can't show different things.
const PortalSvg = ({
  width,
  height,
  title,
  colors,
  boxes,
}: PortalView): JSX.Element => (
  <g fontFamily={DEFAULT_STYLE_PROPS.fontFamily}>
    <rect
      width={width}
      height={height}
      rx={CORNER_RADIUS}
      fill="white"
      stroke={colors.border}
    />
    <rect
      width={width}
      height={HEADER_HEIGHT}
      rx={CORNER_RADIUS}
      fill={colors.background}
      stroke={colors.border}
    />
    <svg
      x={PADDING}
      width={Math.max(0, width - PADDING * 2)}
      height={HEADER_HEIGHT}
      // Clips a long title. tldrawStyles makes every canvas svg overflow.
      style={{ overflow: "hidden" }}
    >
      <text y={25} fontSize={14} fill={colors.text}>
        {title}
      </text>
    </svg>
    {boxes.map((box) => (
      <PreviewBoxSvg key={box.id} box={box} />
    ))}
  </g>
);

const Portal = track(
  ({ editor, shape }: { editor: Editor; shape: TLGeoShape }): JSX.Element => {
    const view = getPortalView(editor, shape);
    const targetId = getPortalTargetId(shape);
    const canOpen =
      !!targetId && !!editor.getPage(targetId) && editor.isIn("select");
    return (
      <HTMLContainer id={shape.id}>
        <svg className="h-full w-full">
          <PortalSvg {...view} />
        </svg>
        {canOpen && (
          <button
            type="button"
            title={`Open ${view.title}`}
            className="pointer-events-auto absolute inset-x-0 top-0 h-10 w-full cursor-pointer border-none bg-transparent"
            // Keeps tldraw from using the click to select. A right-click has to
            // reach it, or the context menu would act on the previous selection.
            onPointerDown={(e) => {
              if (e.button === 0) stopEventPropagation(e);
            }}
            // tldraw cancels the click that follows a touch it sees.
            onTouchEnd={stopEventPropagation}
            onClick={() => enterPage(editor, targetId)}
          />
        )}
      </HTMLContainer>
    );
  },
);

const StockGeo = track(
  ({ render }: { render: () => JSX.Element }): JSX.Element => render(),
);

// tldraw's types resolve to React 19 and this app's to React 18.
type GeoElement = ReturnType<GeoShapeUtil["component"]>;

class PortalGeoShapeUtil extends GeoShapeUtil {
  constructor(editor: Editor) {
    super(editor);
    const { onDoubleClick } = this;
    this.onDoubleClick = ((shape) => {
      const targetId = getPortalTargetId(shape);
      if (!targetId) return onDoubleClick(shape);
      enterPage(editor, targetId);
      // Without a change to apply, tldraw adds a text shape on top of the portal.
      return { id: shape.id, type: shape.type };
    }) as GeoShapeUtil["onDoubleClick"];
  }

  // Leaves out the stock label area. Clicking it puts tldraw in its editing state
  // even though canEdit refuses, and that crashes the canvas.
  override getGeometry(shape: TLGeoShape): Group2d {
    if (!getPortalTargetId(shape)) return super.getGeometry(shape);
    const { w, h, growY } = shape.props;
    return new Group2d({
      children: [
        new Rectangle2d({ width: w, height: h + growY, isFilled: true }),
      ],
    });
  }

  override canEdit = ((shape: TLGeoShape) =>
    !getPortalTargetId(shape)) as () => boolean;

  // Each branch is its own component because the stock one calls hooks, and the
  // MCP tools can turn an existing geo shape into a portal.
  override component(shape: TLGeoShape): GeoElement {
    const element = getPortalTargetId(shape) ? (
      <Portal editor={this.editor} shape={shape} />
    ) : (
      <StockGeo render={() => super.component(shape)} />
    );
    return element as GeoElement;
  }

  override toSvg(shape: TLGeoShape, ctx: SvgExportContext): GeoElement {
    if (!getPortalTargetId(shape)) return super.toSvg(shape, ctx);
    // GeoShapeUtil declares a synchronous toSvg, but tldraw awaits the result.
    return this.portalToSvg(shape) as unknown as GeoElement;
  }

  private async portalToSvg(shape: TLGeoShape): Promise<JSX.Element> {
    const view = getPortalView(this.editor, shape);
    const boxes = await Promise.all(
      view.boxes.map(async (box) => ({
        ...box,
        // An unreachable image leaves its box blank instead of failing the export.
        imageUrl:
          box.imageUrl &&
          (await getDataUriFromUrl(box.imageUrl).catch(() => undefined)),
      })),
    );
    return (
      // The exporter scales the result by the shape's scale.
      <g transform={`scale(${1 / shape.props.scale})`}>
        <PortalSvg {...view} boxes={boxes} />
      </g>
    );
  }
}

// For the editor only. Stores keep the stock geo util, because a portal has to
// stay a valid geo shape for plugin versions that can't draw it.
export const defaultShapeUtilsWithPortals = defaultShapeUtils.map((util) =>
  util.type === PortalGeoShapeUtil.type ? PortalGeoShapeUtil : util,
);
