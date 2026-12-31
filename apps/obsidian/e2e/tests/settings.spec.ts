import { expect, FOLLOWS_DESIGN, test } from "../support/fixtures";
import {
  closeSettings,
  expectNodeOnDisk,
  openPluginSettings,
  readPluginData,
  readVaultFile,
  runCommand,
  settingRow,
  submitNodeModal,
} from "../support/actions";
import { LITERATURE_VAULT } from "../support/graph";

test(
  "add, use and delete a node type",
  FOLLOWS_DESIGN,
  async ({ obsidian, page, step }) => {
    const nodeTypeNames = (): string[] =>
      readPluginData(obsidian).nodeTypes.map(({ name }) => name);

    await step("Settings > Node types > Add node type", async () => {
      const settings = await openPluginSettings(page, "Node types");
      await settings.getByRole("button", { name: "Add node type" }).click();
      await settingRow(settings, "Name").locator("input").fill("Method");
      await settingRow(settings, "Format")
        .locator("input")
        .fill("MTD - {content}");
      await settingRow(settings, "Description")
        .locator("input")
        .fill("How a result was produced");
      await settingRow(settings, "Description").locator("input").blur();
      await expect.poll(nodeTypeNames).toContain("Method");
      await closeSettings(page);
    });

    await step("Create a node of the new type", async () => {
      await runCommand(page, "Create discourse node");
      await submitNodeModal(page, { type: "Method", title: "Aerial survey" });
      await expectNodeOnDisk(obsidian, {
        file: "MTD - Aerial survey.md",
        type: "Method",
      });
    });

    await step("Delete the node type again", async () => {
      const settings = await openPluginSettings(page, "Node types");
      await settings
        .locator(".node-type-item")
        .filter({ hasText: "Method" })
        .getByLabel("Delete node type")
        .click();
      await page
        .locator(".modal")
        .last()
        .getByRole("button", { name: "Confirm" })
        .click();
      await expect.poll(nodeTypeNames).not.toContain("Method");
    });
  },
);

test(
  "add a relation type and allow it between two node types",
  FOLLOWS_DESIGN,
  async ({ obsidian, page, step }) => {
    await step("Settings > Relation types > Add relation type", async () => {
      const settings = await openPluginSettings(page, "Relation types");
      await settings.getByRole("button", { name: "Add relation type" }).click();
      await settings
        .getByPlaceholder(/^Label/)
        .last()
        .fill("replicates");
      await settings
        .getByPlaceholder(/^Complement/)
        .last()
        .fill("is replicated by");
      await settings
        .getByPlaceholder(/^Complement/)
        .last()
        .blur();
      await expect
        .poll(() =>
          readPluginData(obsidian).relationTypes.map(({ label }) => label),
        )
        .toContain("replicates");
    });

    await step(
      "Discourse relations > Evidence replicates Evidence",
      async () => {
        const settings = page.locator(
          ".modal.mod-settings .vertical-tab-content",
        );
        await settings
          .getByRole("button", { name: "Discourse relations", exact: true })
          .click();
        await settings.getByRole("button", { name: "Add relation" }).click();
        const row = settings
          .locator(".discourse-relations .setting-item")
          .last();
        await row.locator("select").nth(0).selectOption({ label: "Evidence" });
        await row
          .locator("select")
          .nth(1)
          .selectOption({ label: "replicates / is replicated by" });
        await row.locator("select").nth(2).selectOption({ label: "Evidence" });

        await expect
          .poll(() => {
            const { nodeTypes, relationTypes, discourseRelations } =
              readPluginData(obsidian);
            const evidence = nodeTypes.find(
              ({ name }) => name === "Evidence",
            )?.id;
            const type = relationTypes.find(
              ({ label }) => label === "replicates",
            )?.id;
            return discourseRelations.some(
              (relation) =>
                relation.sourceId === evidence &&
                relation.destinationId === evidence &&
                relation.relationshipTypeId === type,
            );
          })
          .toBe(true);
      },
    );
  },
);

test.describe("General settings", () => {
  test.use({ vaultFiles: LITERATURE_VAULT });

  test("new nodes go to the folder set in settings", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Set the default discourse nodes folder", async () => {
      const settings = await openPluginSettings(page, "General");
      const input = settingRow(
        settings,
        "Default discourse nodes folder path",
      ).locator("input");
      await input.fill("Graph/Nodes");
      await input.blur();
      await expect
        .poll(() =>
          readVaultFile(
            obsidian,
            ".obsidian/plugins/discourse-graphs/data.json",
          ),
        )
        .toMatch(/"nodesFolderPath":\s*"Graph\/Nodes"/);
      await closeSettings(page);
    });
    await step("Create a claim: it lands in that folder", async () => {
      await runCommand(page, "Create discourse node");
      await submitNodeModal(page, { type: "Claim", title: "Reefs recover" });
      await expectNodeOnDisk(obsidian, {
        file: "Graph/Nodes/CLM - Reefs recover.md",
        type: "Claim",
      });
    });
  });
});

test.describe("Templates", () => {
  test.use({
    vaultFiles: {
      "Templates/Evidence template.md":
        "---\nstatus: draft\n---\n## Method\n\n## Result\n",
      ".obsidian/templates.json": JSON.stringify({ folder: "Templates" }),
    },
  });

  test("a node type's template fills new nodes", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Pick a template for Evidence in settings", async () => {
      const settings = await openPluginSettings(page, "Node types");
      await settings
        .locator(".node-type-item")
        .filter({ hasText: "Evidence" })
        .click();
      await settingRow(settings, "Template")
        .getByRole("button")
        .first()
        .click();
      await settings
        .getByRole("button", { name: "Evidence template" })
        .last()
        .click();
      await expect
        .poll(
          () =>
            readPluginData(obsidian).nodeTypes.find(
              ({ name }) => name === "Evidence",
            )?.template,
        )
        .toBe("Evidence template");
      await closeSettings(page);
    });
    await step("Create evidence: the template is applied", async () => {
      await runCommand(page, "Create discourse node");
      await submitNodeModal(page, { type: "Evidence", title: "Cover halved" });
      const file = "EVD - Cover halved.md";
      await expect
        .poll(() => readVaultFile(obsidian, file))
        .toContain("## Method");
      await expect
        .poll(() => readVaultFile(obsidian, file))
        .toContain("status: draft");
      await expectNodeOnDisk(obsidian, { file, type: "Evidence" });
      // One block of properties, then the template's text and nothing else.
      const [, , text] = readVaultFile(obsidian, file).split(/^---$/m, 3);
      expect(readVaultFile(obsidian, file).match(/^---$/gm)).toHaveLength(2);
      expect(text?.trim()).toBe("## Method\n\n## Result");
      await page.locator(".notice a").filter({ hasText: "EVD" }).click();
      await expect(
        page.locator(".workspace-leaf.mod-active .cm-content"),
      ).toContainText("Result");
    });
  });
});
