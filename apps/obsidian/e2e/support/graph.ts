import type { VaultFiles } from "./obsidianApp";

/**
 * A small literature graph with fixed ids, so a test can start from notes that
 * are already nodes. It mirrors DEFAULT_SETTINGS in src/constants.ts.
 */
const timestamps = { created: 1_700_000_000_000, modified: 1_700_000_000_000 };

export const NODE_TYPES = [
  {
    id: "node_que",
    name: "Question",
    format: "QUE - {content}",
    color: "#99890e",
  },
  {
    id: "node_clm",
    name: "Claim",
    format: "CLM - {content}",
    color: "#7DA13E",
    tag: "clm-candidate",
  },
  {
    id: "node_evd",
    name: "Evidence",
    format: "EVD - {content}",
    color: "#DB134A",
    tag: "evd-candidate",
  },
  {
    id: "node_src",
    name: "Source",
    format: "@{content}",
    color: "#9E9E9E",
    tag: "src-candidate",
  },
].map((nodeType) => ({ ...nodeType, ...timestamps }));

export const RELATION_TYPES = [
  {
    id: "rel_sup",
    label: "supports",
    complement: "is supported by",
    color: "green",
  },
  {
    id: "rel_opp",
    label: "opposes",
    complement: "is opposed by",
    color: "red",
  },
  {
    id: "rel_inf",
    label: "informs",
    complement: "is informed by",
    color: "grey",
  },
  {
    id: "rel_der",
    label: "derived from",
    complement: "has derivation",
    color: "blue",
  },
].map((relationType) => ({ ...relationType, ...timestamps }));

export const RELATIONS = [
  {
    id: "rel3_inf",
    sourceId: "node_evd",
    destinationId: "node_que",
    relationshipTypeId: "rel_inf",
  },
  {
    id: "rel3_sup",
    sourceId: "node_evd",
    destinationId: "node_clm",
    relationshipTypeId: "rel_sup",
  },
  {
    id: "rel3_opp",
    sourceId: "node_evd",
    destinationId: "node_clm",
    relationshipTypeId: "rel_opp",
  },
  {
    id: "rel3_der",
    sourceId: "node_evd",
    destinationId: "node_src",
    relationshipTypeId: "rel_der",
  },
].map((relation) => ({ ...relation, ...timestamps }));

export const PLUGIN_DATA_PATH = ".obsidian/plugins/discourse-graphs/data.json";

export const pluginData = (overrides: object = {}): string =>
  JSON.stringify({
    nodeTypes: NODE_TYPES,
    relationTypes: RELATION_TYPES,
    discourseRelations: RELATIONS,
    ...overrides,
  });

export const nodeNote = (
  nodeTypeId: string,
  body = "",
  nodeInstanceId?: string,
): string =>
  [
    "---",
    `nodeTypeId: ${nodeTypeId}`,
    ...(nodeInstanceId ? [`nodeInstanceId: ${nodeInstanceId}`] : []),
    "---",
    `${body}\n`,
  ].join("\n");

export const CLAIM = "CLM - Heat stress causes bleaching";
export const EVIDENCE = "EVD - Bleaching followed the 2016 heatwave";
export const QUESTION = "QUE - What drives coral bleaching";
export const SOURCE = "@hughes2017";

export const LITERATURE_VAULT: VaultFiles = {
  [PLUGIN_DATA_PATH]: pluginData(),
  [`${CLAIM}.md`]: nodeNote(
    "node_clm",
    "Corals expel their algae in warm water.",
  ),
  [`${EVIDENCE}.md`]: nodeNote("node_evd", "Surveys of 171 reefs."),
  [`${QUESTION}.md`]: nodeNote("node_que", "Open question."),
  [`${SOURCE}.md`]: nodeNote("node_src", "Hughes et al. 2017."),
};

/** The same vault, where the evidence already supports the claim. */
export const RELATED_VAULT: VaultFiles = {
  ...LITERATURE_VAULT,
  [`${CLAIM}.md`]: nodeNote("node_clm", "Warm water.", "inst_claim"),
  [`${EVIDENCE}.md`]: nodeNote("node_evd", "171 reefs.", "inst_evidence"),
  "relations.json": JSON.stringify({
    version: 1,
    lastModified: 0,
    relations: {
      relation_1: {
        id: "relation_1",
        type: "rel_sup",
        source: "inst_evidence",
        destination: "inst_claim",
        created: 0,
      },
    },
  }),
};
