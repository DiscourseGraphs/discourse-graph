import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  CrossAppNode,
  CrossAppNodeSchema,
  CrossAppNodeWithRid,
} from "../../crossAppContracts";
import {
  crossAppNodeSchemaToDbConcept,
  crossAppNodeToDbConcept,
  crossAppRelationTripleSchemaToDbConcept,
  crossAppRelationTypeSchemaToDbConcept,
} from "../crossAppConverters";

const baseSchema: CrossAppNodeSchema = {
  localId: "concept-1",
  rid: "orn:obsidian.schema:vault-a/concept-1",
  createdAt: new Date("2026-06-14T11:00:00Z"),
  authorId: "account-local-1",
  label: "Some concept",
};

const IMPORTED_FROM_RID = "orn:obsidian.schema:vault-b/concept-9";

const baseNode: CrossAppNode = {
  localId: "node-1",
  rid: "orn:obsidian.note:vault-a/node-1",
  createdAt: new Date("2026-06-14T11:00:00Z"),
  authorId: "account-local-1",
  modifiedAt: new Date("2026-06-14T12:00:00Z"),
  nodeType: "concept-1",
  coreTitle: "REM sleep and recall",
  content: { direct: { value: "EVD - REM sleep and recall" } },
};

describe("crossAppNodeSchemaToDbConcept", () => {
  it("maps format to literal_content.format", () => {
    const concept = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      format: "[[CLM]] - {content}",
    });
    expect(concept.literal_content).toEqual({
      label: "Some concept",
      format: "[[CLM]] - {content}",
    });
  });

  it("keeps the template keys alongside format", () => {
    const concept = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      format: "[[CLM]] - {content}",
      template: "* Evidence\n",
      templateTitle: "Claim template",
    });
    expect(concept.literal_content).toEqual({
      label: "Some concept",
      format: "[[CLM]] - {content}",
      template: "Claim template",
      template_content: "* Evidence\n",
    });
  });

  it("maps color to literal_content.color", () => {
    const concept = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      color: "#7DA13E",
    });
    expect(concept.literal_content).toEqual({
      label: "Some concept",
      color: "#7DA13E",
    });
  });

  it("maps importedFromRid to literal_content.importedFromRid", () => {
    const concept = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      importedFromRid: IMPORTED_FROM_RID,
    });
    expect(concept.literal_content).toStrictEqual({
      label: "Some concept",
      importedFromRid: IMPORTED_FROM_RID,
    });
  });

  it("writes the label into literal_content as well as the name", () => {
    const concept = crossAppNodeSchemaToDbConcept(baseSchema);
    expect(concept.name).toBe("Some concept");
    expect(concept.literal_content).toEqual({ label: "Some concept" });
  });

  it("stores slot definitions as roles plus local reference content", () => {
    const result = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      templateTitle: "Template Title",
      slotDefinitions: { evidence: "evidence-type", claim: "claim-type" },
    });
    expect(result.literal_content).toEqual({
      label: "Some concept",
      template: "Template Title",
      roles: ["evidence", "claim"],
    });
    expect(result.local_reference_content).toEqual({
      evidence: "evidence-type",
      claim: "claim-type",
    });
  });

  it("omits roles and reference content when there are no slot definitions", () => {
    const result = crossAppNodeSchemaToDbConcept({
      ...baseSchema,
      slotDefinitions: {},
    });
    expect(result.literal_content).toEqual({ label: "Some concept" });
    expect(result).not.toHaveProperty("local_reference_content");
  });
});

describe("crossAppRelationTypeSchemaToDbConcept", () => {
  const relationType = {
    ...baseSchema,
    label: "supports",
    complement: "is supported by",
  };

  it("maps color to literal_content.color", () => {
    expect(
      crossAppRelationTypeSchemaToDbConcept({ ...relationType, color: "green" })
        .literal_content,
    ).toStrictEqual({
      roles: ["source", "destination"],
      label: "supports",
      complement: "is supported by",
      color: "green",
    });
  });

  it("leaves color out of literal_content when the relation type has none", () => {
    expect(
      crossAppRelationTypeSchemaToDbConcept(relationType).literal_content,
    ).toStrictEqual({
      roles: ["source", "destination"],
      label: "supports",
      complement: "is supported by",
    });
  });

  it("maps importedFromRid to literal_content.importedFromRid", () => {
    expect(
      crossAppRelationTypeSchemaToDbConcept({
        ...relationType,
        importedFromRid: IMPORTED_FROM_RID,
      }).literal_content,
    ).toStrictEqual({
      roles: ["source", "destination"],
      label: "supports",
      complement: "is supported by",
      importedFromRid: IMPORTED_FROM_RID,
    });
  });
});

describe("crossAppRelationTripleSchemaToDbConcept", () => {
  const triple = {
    ...baseSchema,
    label: "supports",
    complement: "is supported by",
    sourceType: "evidence-type",
    destinationType: "claim-type",
  };

  it("maps importedFromRid to literal_content.importedFromRid", () => {
    expect(
      crossAppRelationTripleSchemaToDbConcept({
        ...triple,
        importedFromRid: IMPORTED_FROM_RID,
      })?.literal_content,
    ).toStrictEqual({
      roles: ["source", "destination"],
      label: "supports",
      complement: "is supported by",
      importedFromRid: IMPORTED_FROM_RID,
    });
  });

  it("leaves importedFromRid out of literal_content when the triple has none", () => {
    expect(
      crossAppRelationTripleSchemaToDbConcept(triple)?.literal_content,
    ).toStrictEqual({
      roles: ["source", "destination"],
      label: "supports",
      complement: "is supported by",
    });
  });
});

describe("crossAppNodeToDbConcept", () => {
  it("requires a modification time for every node and a RID for identified nodes", () => {
    expectTypeOf<CrossAppNode["modifiedAt"]>().toEqualTypeOf<Date>();
    expectTypeOf<CrossAppNode["rid"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CrossAppNodeWithRid["rid"]>().toEqualTypeOf<string>();
  });

  it("maps sourceData to literal_content.source_data", () => {
    expect(
      crossAppNodeToDbConcept({
        ...baseNode,
        sourceData: { tags: ["sleep"], reviewed: null },
      }).literal_content,
    ).toStrictEqual({
      core_title: "REM sleep and recall",
      source_data: { tags: ["sleep"], reviewed: null },
    });
  });

  it("leaves source_data out of literal_content when the node has no sourceData", () => {
    expect(crossAppNodeToDbConcept(baseNode).literal_content).toStrictEqual({
      core_title: "REM sleep and recall",
    });
  });

  it("stores node slots as local reference content", () => {
    expect(
      crossAppNodeToDbConcept({
        ...baseNode,
        slots: { evidence: "node-5" },
      }).local_reference_content,
    ).toEqual({ evidence: "node-5" });
  });

  it("omits reference content when the node has no slots", () => {
    expect(crossAppNodeToDbConcept(baseNode)).not.toHaveProperty(
      "local_reference_content",
    );
  });

  it("writes the description as a direct_and_description content beside direct", () => {
    const concept = crossAppNodeToDbConcept({
      ...baseNode,
      content: {
        direct: { value: "EVD - REM sleep and recall" },
        directAndDescription: {
          value: "EVD - REM sleep and recall Subjects recalled more",
          authorId: "account-local-2",
        },
      },
    });
    expect(concept.name).toBe("EVD - REM sleep and recall");
    expect(
      concept.contents_inline?.map(({ variant, text, author_local_id }) => ({
        variant,
        text,
        author_local_id,
      })),
    ).toEqual([
      {
        variant: "direct",
        text: "EVD - REM sleep and recall",
        author_local_id: "account-local-1",
      },
      {
        variant: "direct_and_description",
        text: "EVD - REM sleep and recall Subjects recalled more",
        author_local_id: "account-local-2",
      },
    ]);
  });

  it("writes only the direct content when the node has no description", () => {
    expect(
      crossAppNodeToDbConcept(baseNode).contents_inline?.map(
        ({ variant }) => variant,
      ),
    ).toEqual(["direct"]);
  });
});
