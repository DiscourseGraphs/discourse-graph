import { expect, test } from "../support/fixtures";
import {
  chooseFromSubmenu,
  DEFAULT_NODE_TYPES,
  editorLine,
  expectNodeOnDisk,
  nodeModal,
  openNote,
  readVaultFile,
  runCommand,
  selectLine,
  submitNodeModal,
} from "../support/actions";

const lineFor = (type: string): string => `Coral ${type.toLowerCase()} text`;

const NOTES = [
  "Reading notes",
  ...DEFAULT_NODE_TYPES.map(({ name }) => lineFor(name)),
  "Last line",
].join("\n\n");

test.describe("Create a node of every default type", () => {
  test.use({ vaultFiles: { "Notes.md": NOTES } });

  test("from the command palette", async ({ obsidian, page, step }) => {
    for (const { name, prefix } of DEFAULT_NODE_TYPES) {
      await step(`Create a ${name} from the command palette`, async () => {
        await runCommand(page, "Create discourse node");
        await submitNodeModal(page, { type: name, title: `Palette ${name}` });
        await expectNodeOnDisk(obsidian, {
          file: `${prefix}Palette ${name}.md`,
          type: name,
        });
      });
    }
  });

  test("from selected text with the \\ key", async ({
    obsidian,
    page,
    step,
  }) => {
    await openNote(page, "Notes.md");
    for (const { name, prefix } of DEFAULT_NODE_TYPES) {
      await step(`Select a line, press \\ and pick ${name}`, async () => {
        await selectLine(page, lineFor(name));
        await page.keyboard.press("\\");
        await page
          .locator(".inline-node-type-items-container > div")
          .filter({ hasText: name })
          .click();
        await expect(nodeModal(page).locator("textarea")).toHaveValue(
          lineFor(name),
        );
        await submitNodeModal(page, {});
        await expectNodeOnDisk(obsidian, {
          file: `${prefix}${lineFor(name)}.md`,
          type: name,
        });
        await expect
          .poll(() => readVaultFile(obsidian, "Notes.md"))
          .toContain(`[[${prefix}${lineFor(name)}]]`);
      });
    }
  });

  test("from the right-click menu", async ({ obsidian, page, step }) => {
    await openNote(page, "Notes.md");
    for (const { name, prefix } of DEFAULT_NODE_TYPES) {
      await step(`Right-click a selection and choose ${name}`, async () => {
        await selectLine(page, lineFor(name));
        await editorLine(page, lineFor(name)).click({
          button: "right",
          position: { x: 40, y: 10 },
        });
        await chooseFromSubmenu(page, {
          menuItem: "Turn into discourse node",
          choice: name,
        });
        await submitNodeModal(page, {});
        await expectNodeOnDisk(obsidian, {
          file: `${prefix}${lineFor(name)}.md`,
          type: name,
        });
        await expect
          .poll(() => readVaultFile(obsidian, "Notes.md"))
          .toContain(`[[${prefix}${lineFor(name)}]]`);
      });
    }
  });
});

test.describe("Turn an existing note into a node", () => {
  test.use({ vaultFiles: { "Reefs are warming.md": "Some notes.\n" } });

  test("from the file explorer's right-click menu", async ({
    obsidian,
    page,
    step,
  }) => {
    await step(
      "Right-click the note and choose Convert into > Claim",
      async () => {
        await page
          .locator('.nav-file-title[data-path="Reefs are warming.md"]')
          .click({ button: "right" });
        await chooseFromSubmenu(page, {
          menuItem: "Convert into",
          choice: "Claim",
        });
        await submitNodeModal(page, {});
      },
    );
    await step("The note is renamed and keeps its text", async () => {
      await expectNodeOnDisk(obsidian, {
        file: "CLM - Reefs are warming.md",
        type: "Claim",
      });
      expect(readVaultFile(obsidian, "CLM - Reefs are warming.md")).toContain(
        "Some notes.",
      );
      expect(readVaultFile(obsidian, "Reefs are warming.md")).toBe("");
    });
  });
});
