import fs from "node:fs";
import { expect, test } from "../support/fixtures";
import {
  answerFileDialog,
  expectNodeOnDisk,
  expectNotice,
  readPluginData,
  readVaultFile,
  runCommand,
  submitNodeModal,
} from "../support/actions";
import {
  NODE_TYPES,
  PLUGIN_DATA_PATH,
  pluginData,
  RELATIONS,
} from "../support/graph";

const TEMPLATES_CONFIG = {
  ".obsidian/templates.json": JSON.stringify({ folder: "Templates" }),
  "Templates/.keep": "",
};

const METHOD = {
  ...NODE_TYPES[0],
  id: "node_mtd",
  name: "Method",
  format: "MTD - {content}",
  template: "Method template",
};

test.describe("Share node types between vaults", () => {
  test.use({
    vaultFiles: {
      ...TEMPLATES_CONFIG,
      "Templates/Method template.md": "## Protocol\n",
      [PLUGIN_DATA_PATH]: pluginData({
        nodeTypes: [...NODE_TYPES, METHOD],
        discourseRelations: [
          ...RELATIONS,
          {
            ...RELATIONS[0],
            id: "rel3_mtd",
            sourceId: "node_mtd",
            destinationId: "node_evd",
          },
        ],
      }),
    },
  });

  test("export from one vault, import into another", async ({
    page,
    openAnotherVault,
    step,
  }, testInfo) => {
    const schemaFile = testInfo.outputPath("dg-schema.json");

    await step("Vault 1: export the schema", async () => {
      await answerFileDialog(page, schemaFile);
      await runCommand(page, "Export discourse graph schema");
      const modal = page.locator(".modal").last();
      await expect(modal).toContainText("5 node type(s)");
      await modal.getByRole("button", { name: "Export schema" }).click();
      await expectNotice(page, "Exported schema to");
      expect(fs.readFileSync(schemaFile, "utf8")).toContain("## Protocol");
    });

    const second = await openAnotherVault(TEMPLATES_CONFIG);

    await step("Vault 2: import the file", async () => {
      await answerFileDialog(second.page, schemaFile);
      await runCommand(second.page, "Import discourse graph schema");
      const modal = second.page.locator(".modal").last();
      await modal.getByRole("button", { name: "Choose schema file" }).click();
      await expect(modal).toContainText("Import schema preview");
      await expect(modal).toContainText("Method");
      await modal
        .getByRole("button", { name: /Import selected|Choose what to keep/ })
        .click();
      const importSelected = modal.getByRole("button", {
        name: "Import selected",
      });
      if (await importSelected.isVisible()) await importSelected.click();
      await expect
        .poll(() =>
          readPluginData(second)
            .nodeTypes.map(({ name }) => name)
            .sort(),
        )
        .toEqual(["Claim", "Evidence", "Method", "Question", "Source"]);
    });

    await step("Vault 2: the new type works, template included", async () => {
      await expect(second.page.locator(".modal")).toHaveCount(0);
      const { nodeTypes, relationTypes, discourseRelations } =
        readPluginData(second);
      expect(discourseRelations).toContainEqual(
        expect.objectContaining({
          sourceId: nodeTypes.find((n) => n.name === "Method")?.id,
          destinationId: nodeTypes.find((n) => n.name === "Evidence")?.id,
          relationshipTypeId: relationTypes.find((r) => r.label === "informs")
            ?.id,
        }),
      );
      await runCommand(second.page, "Create discourse node");
      await submitNodeModal(second.page, {
        type: "Method",
        title: "Aerial survey",
      });
      await expectNodeOnDisk(second, {
        file: "MTD - Aerial survey.md",
        type: "Method",
      });
      await expect
        .poll(() => readVaultFile(second, "MTD - Aerial survey.md"))
        .toContain("## Protocol");
    });
  });
});
