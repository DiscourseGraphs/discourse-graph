import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type DiscourseGraphPlugin from "~/index";
import type { DiscourseRelation } from "~/types";
import RelationshipSettings from "~/components/RelationshipSettings";

const pluginRef: { current?: DiscourseGraphPlugin } = {};

vi.mock("~/components/PluginContext", () => ({
  usePlugin: (): DiscourseGraphPlugin => pluginRef.current!,
}));

const relation = ({
  id,
  sourceId,
  importedFromRid,
}: {
  id: string;
  sourceId: string;
  importedFromRid?: string;
}): DiscourseRelation => ({
  id,
  sourceId,
  destinationId: "target",
  relationshipTypeId: "supports",
  created: 0,
  modified: 0,
  importedFromRid,
});

const localRelation = relation({ id: "local", sourceId: "local-source" });
const importedRelation = relation({
  id: "imported",
  sourceId: "imported-source",
  importedFromRid: "orn:obsidian.relation:other-vault/imported",
});

const renderSettings = (discourseRelations: DiscourseRelation[]): string => {
  pluginRef.current = {
    settings: {
      nodeTypes: ["local-source", "imported-source", "target"].map((id) => ({
        id,
        name: id,
        format: "",
        created: 0,
        modified: 0,
      })),
      relationTypes: [
        {
          id: "supports",
          label: "supports",
          complement: "is supported by",
          color: "black",
          created: 0,
          modified: 0,
        },
      ],
      discourseRelations,
      spaceNames: {},
    },
  } as unknown as DiscourseGraphPlugin;
  return renderToStaticMarkup(createElement(RelationshipSettings));
};

const positionOf = (html: string, marker: string): number => {
  const position = html.indexOf(marker);
  expect(position, `missing ${marker}`).toBeGreaterThanOrEqual(0);
  return position;
};

const ADD_BUTTON = ">Add relation</button>";
const IMPORTED_HEADING = ">Imported</h4>";
const LOCAL_ROW = 'value="local-source" selected=""';
const IMPORTED_ROW = 'value="imported-source" selected=""';

describe("RelationshipSettings add relation placement", () => {
  it("shows the button when there are no relations", () => {
    const html = renderSettings([]);

    positionOf(html, ADD_BUTTON);
    expect(html).not.toContain(IMPORTED_HEADING);
  });

  it("places the button after local relations", () => {
    const html = renderSettings([localRelation]);

    expect(positionOf(html, LOCAL_ROW)).toBeLessThan(
      positionOf(html, ADD_BUTTON),
    );
  });

  it("places the button before the imported section when no local relations exist", () => {
    const html = renderSettings([importedRelation]);

    expect(positionOf(html, ADD_BUTTON)).toBeLessThan(
      positionOf(html, IMPORTED_HEADING),
    );
  });

  it("places the button between local and imported relations, whatever their stored order", () => {
    const html = renderSettings([importedRelation, localRelation]);

    const addButton = positionOf(html, ADD_BUTTON);
    expect(positionOf(html, LOCAL_ROW)).toBeLessThan(addButton);
    expect(addButton).toBeLessThan(positionOf(html, IMPORTED_HEADING));
    expect(positionOf(html, IMPORTED_HEADING)).toBeLessThan(
      positionOf(html, IMPORTED_ROW),
    );
  });
});
