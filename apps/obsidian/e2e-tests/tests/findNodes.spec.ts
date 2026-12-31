import { expect, FOLLOWS_DESIGN, test } from "../support/fixtures";
import {
  editorLine,
  expectNodeOnDisk,
  expectNotice,
  isObsidianAtLeast,
  openNote,
  readVaultFile,
  runCommand,
  submitNodeModal,
} from "../support/actions";
import {
  CLAIM,
  EVIDENCE,
  LITERATURE_VAULT,
  PLUGIN_DATA_PATH,
  pluginData,
  QUESTION,
  SOURCE,
} from "../support/graph";

test.describe("Node search", () => {
  test.use({ vaultFiles: LITERATURE_VAULT });

  test("filter by type, search, open the result", async ({ page, step }) => {
    const modal = page.locator(".modal").last();
    const results = modal.locator(".dg-search-result-title");

    await step("Open node search: every node is listed", async () => {
      await runCommand(page, "Open node search");
      await expect(results).toHaveCount(4);
    });
    await step("Type a type name and press Tab to filter by it", async () => {
      // Matches no title, so only the filter can bring up a result.
      await page.keyboard.type("sourc");
      await expect(results).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(results).toHaveText([/hughes2017/]);
    });
    await step("Clear the filter and search by title", async () => {
      // The first Backspace highlights the filter, the second removes it.
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await expect(results).toHaveCount(4);
      await page.keyboard.type("heat stress");
      await expect(results.first()).toContainText("Heat stress causes");
    });
    await step("Press Enter to open it", async () => {
      await page.keyboard.press("Enter");
      await expect(
        page.locator(".workspace-leaf.mod-active .view-header-title"),
      ).toHaveText(CLAIM);
    });
  });
});

test.describe("Sort node search", () => {
  test.use({ vaultFiles: { [PLUGIN_DATA_PATH]: pluginData() } });

  test(
    "by date created and by date modified",
    FOLLOWS_DESIGN,
    async ({ obsidian, page, step }) => {
      const older = "CLM - Made first, edited last";
      const newer = "CLM - Made last";
      const modal = page.locator(".modal").last();
      const results = modal.locator(".dg-search-result-title");
      const sortBy = async (option: string): Promise<void> => {
        const menu = modal.getByRole("button", { name: /^Sort by/ });
        if ((await menu.getAttribute("aria-expanded")) !== "true")
          await menu.click();
        await modal
          .getByRole("menuitemradio", { name: option, exact: true })
          .click();
      };

      await step("Create two claims, then edit the first one", async () => {
        for (const file of [older, newer]) {
          await runCommand(page, "Create discourse node");
          await submitNodeModal(page, {
            type: "Claim",
            title: file.replace("CLM - ", ""),
          });
          await expectNodeOnDisk(obsidian, {
            file: `${file}.md`,
            type: "Claim",
          });
        }
        await openNote(page, `${older}.md`);
        await page.locator(".workspace-leaf.mod-active .cm-content").click();
        await page.keyboard.press("ControlOrMeta+End");
        await page.keyboard.type("Edited later.");
        await expect
          .poll(() => readVaultFile(obsidian, `${older}.md`))
          .toContain("Edited later.");
      });
      await step("Date created: the last one made comes first", async () => {
        await runCommand(page, "Open node search");
        await expect(results).toHaveCount(2);
        await sortBy("Date created");
        await expect(results).toHaveText([/Made last/, /Made first/]);
      });
      await step("Date modified: the last one edited comes first", async () => {
        await sortBy("Date modified");
        await expect(results).toHaveText([/Made first/, /Made last/]);
      });
    },
  );
});

test.describe("Base view", () => {
  test.use({ vaultFiles: LITERATURE_VAULT });

  test("list every claim in a table", async ({ obsidian, page, step }) => {
    test.skip(
      !(await isObsidianAtLeast(page, "1.9")),
      "Obsidian has had Bases since 1.9",
    );
    await step("Create a Base view for claims", async () => {
      await runCommand(page, "Create Base view for node type");
      await page
        .locator(".prompt, .modal")
        .last()
        .locator(".suggestion-item")
        .filter({ hasText: "Claim" })
        .click();
      await expect
        .poll(() => readVaultFile(obsidian, "Claim Nodes.base"))
        .toContain('nodeTypeId == "node_clm"');
    });
    await step("It opens and shows only the claim", async () => {
      const table = page.locator(
        '.workspace-leaf.mod-active .workspace-leaf-content[data-type="bases"]',
      );
      await expect(table).toContainText(CLAIM);
      await expect(table).not.toContainText(EVIDENCE);
      await expect(table).not.toContainText(QUESTION);
      await expect(table).not.toContainText(SOURCE);
    });
  });
});

test.describe("Node summoning menu", () => {
  test.use({
    vaultFiles: { ...LITERATURE_VAULT, "Notes.md": "First line\n\nCompare \n" },
  });

  test("type @ to link a node", async ({ obsidian, page, step }) => {
    await step("Type @ and part of a title", async () => {
      await openNote(page, "Notes.md");
      await editorLine(page, "Compare").click();
      await page.keyboard.press("End");
      await page.keyboard.type("@heatwave");
    });
    await step("Pick the node: a link replaces the text", async () => {
      await page
        .locator(".suggestion-item, [role=option]")
        .filter({ hasText: "2016 heatwave" })
        .first()
        .click();
      await expect
        .poll(() => readVaultFile(obsidian, "Notes.md"))
        .toContain(`Compare [[${EVIDENCE}]]`);
    });
  });
  test("show only claims", FOLLOWS_DESIGN, async ({ page, step }) => {
    const menu = page.locator(".dg-node-summon-menu");
    await step("Type @: every type of node is listed", async () => {
      await openNote(page, "Notes.md");
      await editorLine(page, "Compare").click();
      await page.keyboard.press("End");
      await page.keyboard.type("@");
      await expect(menu).toContainText("Heat stress");
      await expect(menu).toContainText("2016 heatwave");
    });
    await step("Filter by type > Claim > Only", async () => {
      await menu.getByRole("button", { name: "Filter by type" }).click();
      const claim = menu.locator("label").filter({ hasText: "Claim" });
      await claim.hover();
      await claim.locator("..").getByRole("button", { name: "Only" }).click();
      await expect(menu.locator(".suggestion-item")).toHaveText([CLAIM]);
      await expect(menu).not.toContainText("2016 heatwave");
    });
  });
});

test.describe("Node tags", () => {
  test.use({
    vaultFiles: {
      [PLUGIN_DATA_PATH]: pluginData(),
      "Notes.md":
        "First line\n\nReefs adapt slowly #clm-candidate\n\nLast line",
    },
  });

  test("create a claim from a tagged line", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Hover the tag and click Create Claim", async () => {
      await openNote(page, "Notes.md");
      const tag = editorLine(page, "Reefs adapt").locator(".cm-hashtag-end");
      // Obsidian can draw the line again right then, which closes the button.
      await expect(async () => {
        await tag.hover();
        await page.locator(".dg-create-node-button").click({ timeout: 2_000 });
      }).toPass();
    });
    await step("Confirm: the line becomes a claim", async () => {
      await submitNodeModal(page, {});
      await expectNodeOnDisk(obsidian, {
        file: "CLM - Reefs adapt slowly.md",
        type: "Claim",
      });
      await expect
        .poll(() => readVaultFile(obsidian, "Notes.md"))
        .toContain("[[CLM - Reefs adapt slowly]]");
    });
  });
});

test.describe("Bulk identify", () => {
  test.use({
    vaultFiles: {
      [PLUGIN_DATA_PATH]: pluginData(),
      "Old/CLM - Reefs adapt.md": "Old claim text.",
      "Old/CLM - Algae matter.md": "Another old claim.",
      "Old/CLM - Not sure yet.md": "Leave this one.",
      "Old/Meeting notes.md": "Not a node.",
    },
  });

  test("turn old notes into nodes by title", async ({
    obsidian,
    page,
    step,
  }) => {
    const modal = page.locator(".modal").last();
    await step("Scan the vault for claim titles", async () => {
      await runCommand(page, "Bulk identify discourse nodes");
      await modal.getByText("Claim", { exact: true }).click();
      await modal.getByRole("button", { name: "Scan Vault" }).click();
      await expect(modal).toContainText("Review candidates");
      await expect(modal).toContainText("CLM - Reefs adapt");
      await expect(modal).not.toContainText("Meeting notes");
    });
    await step("Tick two of the three and identify them", async () => {
      for (const title of ["CLM - Reefs adapt", "CLM - Algae matter"])
        await modal
          .locator("div.items-start")
          .filter({ hasText: title })
          .getByRole("checkbox")
          .check();
      await modal
        .getByRole("button", { name: /Identify selected as discourse nodes/ })
        .click();
      for (const file of ["CLM - Reefs adapt.md", "CLM - Algae matter.md"]) {
        await expectNodeOnDisk(obsidian, {
          file: `Old/${file}`,
          type: "Claim",
        });
        expect(readVaultFile(obsidian, `Old/${file}`)).toContain(
          file.includes("Reefs") ? "Old claim text." : "Another old claim.",
        );
      }
      await expectNotice(page, "Successfully identified 2 files");
      expect(readVaultFile(obsidian, "Old/CLM - Not sure yet.md")).toBe(
        "Leave this one.",
      );
      expect(readVaultFile(obsidian, "Old/Meeting notes.md")).toBe(
        "Not a node.",
      );
    });
  });
});
