import { describe, expect, it, vi, type Mock } from "vitest";
import type DiscourseGraphPlugin from "~/index";
import {
  NODE_TYPE_ID_PROPERTY_KEY,
  registerNodeTypeIdPropertyWidget,
} from "~/components/nodeTypeIdPropertyWidget";
import type {
  PropertyWidget,
  PropertyWidgetComponentBase,
} from "~/utils/obsidianUnofficialTypes";

const getRegisteredWidget = (): PropertyWidget => {
  const registeredTypeWidgets: Record<string, PropertyWidget> = {};
  const setType = vi.fn().mockResolvedValue(undefined);
  const plugin = {
    app: {
      metadataTypeManager: {
        registeredTypeWidgets,
        getAssignedWidget: () => null,
        setType,
      },
    },
    settings: { nodeTypes: [{ id: "node_claim", name: "Claim" }] },
  } as unknown as DiscourseGraphPlugin;

  registerNodeTypeIdPropertyWidget(plugin);

  const [property, widgetType] = setType.mock.calls[0] as [string, string];
  expect(property).toBe(NODE_TYPE_ID_PROPERTY_KEY);
  const widget = registeredTypeWidgets[widgetType];
  if (!widget) throw new Error(`No widget registered as ${widgetType}`);
  return widget;
};

const renderWidget = (
  widget: PropertyWidget,
): { component: PropertyWidgetComponentBase; createSpan: Mock } => {
  const createSpan = vi.fn(() => ({ setAttr: vi.fn(), tabIndex: -1 }));
  const component = widget.render(
    { createSpan } as unknown as HTMLElement,
    "node_claim",
    {} as Parameters<PropertyWidget["render"]>[2],
  );
  return { component, createSpan };
};

describe("nodeTypeId property widget", () => {
  it("shows the node type's name", () => {
    const { createSpan } = renderWidget(getRegisteredWidget());

    expect(createSpan).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Claim" }),
    );
  });

  it("can be told to finish editing, as Obsidian 1.16 does before it leaves a note", () => {
    const { component } = renderWidget(getRegisteredWidget());

    expect(() => component.finishPopoverEdit()).not.toThrow();
  });
});
