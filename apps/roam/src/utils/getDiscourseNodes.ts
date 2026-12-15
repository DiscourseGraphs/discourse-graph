import {
  getAllDiscourseNodes,
  type SettingsSnapshot,
} from "~/components/settings/utils/accessors";
import { Condition } from "./types";
import { InputTextNode } from "roamjs-components/types";

export const excludeDefaultNodes = (node: DiscourseNode) => {
  return node.backedBy !== "default";
};

export const getRelationEndpointNodeTypes = (nodes: DiscourseNode[]) =>
  nodes.filter(excludeDefaultNodes).map((n) => n.type);

// TODO - only text and type should be required
export type DiscourseNode = {
  text: string;
  type: string;
  shortcut: string;
  tag?: string;
  specification: Condition[];
  backedBy: "user" | "default";
  canvasSettings: {
    [k: string]: string;
  };
  // @deprecated - use specification instead
  format: string;
  graphOverview?: boolean;
  description?: string;
  template?: InputTextNode[];
  embeddingRef?: string;
  embeddingRefUid?: string;
  isFirstChild?: {
    uid: string;
    value: boolean;
  };
};

const DEFAULT_NODES: DiscourseNode[] = [
  {
    text: "Page",
    type: "page-node",
    shortcut: "p",
    tag: "",
    format: "{content}",
    specification: [
      {
        type: "clause",
        source: "Page",
        relation: "has title",
        target: "/^(.*)$/",
        uid: window.roamAlphaAPI.util.generateUID(),
      },
    ],
    canvasSettings: { color: "#000000" },
    backedBy: "default",
  },
  {
    text: "Block",
    type: "blck-node",
    shortcut: "b",
    tag: "",
    format: "{content}",
    specification: [
      {
        type: "clause",
        source: "Block",
        relation: "is in page",
        target: "_",
        uid: window.roamAlphaAPI.util.generateUID(),
      },
    ],
    canvasSettings: { color: "#505050" },
    backedBy: "default",
  },
];

const getDiscourseNodes = (snapshot?: SettingsSnapshot) => {
  const configuredNodes = getAllDiscourseNodes();
  const configuredNodeTexts = new Set(configuredNodes.map((n) => n.text));
  const defaultNodes = DEFAULT_NODES.filter(
    (n) => !configuredNodeTexts.has(n.text),
  );
  return configuredNodes.concat(defaultNodes);
};

export default getDiscourseNodes;
