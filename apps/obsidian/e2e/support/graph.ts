import type { VaultFiles } from "./obsidianApp";

/**
 * A small literature graph with fixed ids, so a test can start from notes that
 * are already nodes. It mirrors DEFAULT_SETTINGS in src/constants.ts.
 */
const timestamps = { created: 1_700_000_000_000, modified: 1_700_000_000_000 };

export const NODE_TYPES = (
  [
    ["node_que", "Question", "QUE - {content}", "#99890e"],
    ["node_clm", "Claim", "CLM - {content}", "#7DA13E", "clm-candidate"],
    ["node_evd", "Evidence", "EVD - {content}", "#DB134A", "evd-candidate"],
    ["node_src", "Source", "@{content}", "#9E9E9E", "src-candidate"],
  ] as const
).map(([id, name, format, color, tag]) => ({
  id,
  name,
  format,
  color,
  tag,
  ...timestamps,
}));

const RELATION_TYPES = (
  [
    ["rel_sup", "supports", "is supported by", "green"],
    ["rel_opp", "opposes", "is opposed by", "red"],
    ["rel_inf", "informs", "is informed by", "grey"],
    ["rel_der", "derived from", "has derivation", "blue"],
  ] as const
).map(([id, label, complement, color]) => ({
  id,
  label,
  complement,
  color,
  ...timestamps,
}));

const evidenceRelation = (type: string, destinationId: string) => ({
  id: `rel3_${type}`,
  sourceId: "node_evd",
  destinationId,
  relationshipTypeId: `rel_${type}`,
  ...timestamps,
});

export const RELATIONS = [
  evidenceRelation("inf", "node_que"),
  evidenceRelation("sup", "node_clm"),
  evidenceRelation("opp", "node_clm"),
  evidenceRelation("der", "node_src"),
];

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
