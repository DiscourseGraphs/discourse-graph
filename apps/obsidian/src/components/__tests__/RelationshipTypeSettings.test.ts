import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type DiscourseGraphPlugin from "~/index";
import type { DiscourseRelationType } from "~/types";
import RelationshipTypeSettings from "~/components/RelationshipTypeSettings";

const pluginRef: { current?: DiscourseGraphPlugin } = {};

vi.mock("~/components/PluginContext", () => ({
  usePlugin: (): DiscourseGraphPlugin => pluginRef.current!,
}));

const relationType = ({
  id,
  label,
  importedFromRid,
}: {
  id: string;
  label: string;
  importedFromRid?: string;
}): DiscourseRelationType => ({
  id,
  label,
  complement: `${label} complement`,
  color: "black",
  created: 0,
  modified: 0,
  importedFromRid,
});

const localType = relationType({ id: "local", label: "local-label" });
const importedType = relationType({
  id: "imported",
  label: "imported-label",
  importedFromRid: "orn:obsidian.relationType:other-vault/imported",
});

const renderSettings = (relationTypes: DiscourseRelationType[]): string => {
  pluginRef.current = {
    settings: { relationTypes, discourseRelations: [], spaceNames: {} },
  } as unknown as DiscourseGraphPlugin;
  return renderToStaticMarkup(createElement(RelationshipTypeSettings));
};

const positionOf = (html: string, marker: string): number => {
  const position = html.indexOf(marker);
  expect(position, `missing ${marker}`).toBeGreaterThanOrEqual(0);
  return position;
};

const ADD_BUTTON = ">Add relation type</button>";
const IMPORTED_HEADING = ">Imported</h4>";
const LOCAL_ROW = 'value="local-label"';
const IMPORTED_ROW = 'value="imported-label"';

describe("RelationshipTypeSettings add relation type placement", () => {
  it("shows the button when there are no relation types", () => {
    const html = renderSettings([]);

    positionOf(html, ADD_BUTTON);
    expect(html).not.toContain(IMPORTED_HEADING);
  });

  it("places the button after local relation types", () => {
    const html = renderSettings([localType]);

    expect(positionOf(html, LOCAL_ROW)).toBeLessThan(
      positionOf(html, ADD_BUTTON),
    );
  });

  it("places the button before the imported section when no local relation types exist", () => {
    const html = renderSettings([importedType]);

    expect(positionOf(html, ADD_BUTTON)).toBeLessThan(
      positionOf(html, IMPORTED_HEADING),
    );
  });

  it("places the button between local and imported relation types, whatever their stored order", () => {
    const html = renderSettings([importedType, localType]);

    const addButton = positionOf(html, ADD_BUTTON);
    expect(positionOf(html, LOCAL_ROW)).toBeLessThan(addButton);
    expect(addButton).toBeLessThan(positionOf(html, IMPORTED_HEADING));
    expect(positionOf(html, IMPORTED_HEADING)).toBeLessThan(
      positionOf(html, IMPORTED_ROW),
    );
  });
});
