import React from "react";
import { colord } from "colord";
import {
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
} from "~/components/canvas/DiscourseNodeUtil";
import { enterPage, getPortalTargetId, getPortalTitle } from "./nestedPages";

// Matches `h-10` on the title bar button.
const HEADER_HEIGHT = 40;
const PADDING = 8;
const CORNER_RADIUS = 8;

type PortalView = {
  width: number;
  height: number;
  title: string;
  colors: PleasingColorScheme;
};

const getPortalView = (editor: Editor, shape: TLGeoShape): PortalView => {
  const { w, h } = editor.getShapeGeometry(shape).bounds;
  return {
    width: w,
    height: h,
    title: getPortalTitle(editor, shape),
    colors: getPleasingColors(colord(COLOR_PALETTE[shape.props.color])),
  };
};

// The canvas and exports both draw this, so they can't show different things.
const PortalSvg = ({
  width,
  height,
  title,
  colors,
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
    const element = (
      // The exporter scales the result by the shape's scale.
      <g transform={`scale(${1 / shape.props.scale})`}>
        <PortalSvg {...getPortalView(this.editor, shape)} />
      </g>
    );
    return element as GeoElement;
  }
}

// For the editor only. Stores keep the stock geo util, because a portal has to
// stay a valid geo shape for plugin versions that can't draw it.
export const defaultShapeUtilsWithPortals = defaultShapeUtils.map((util) =>
  util.type === PortalGeoShapeUtil.type ? PortalGeoShapeUtil : util,
);
