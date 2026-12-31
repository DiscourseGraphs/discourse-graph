import { expect, knownBug, FOLLOWS_DESIGN, test } from "../support/fixtures";
import {
  addRelation,
  discourseContext,
  editorLine,
  expectNotice,
  expectNodeOnDisk,
  isObsidianAtLeast,
  nodeModal,
  openDiscourseContext,
  openNote,
  readRelations,
  readVault,
  readVaultFile,
  runCommand,
  selectLine,
  submitNodeModal,
} from "../support/actions";
import {
  CLAIM,
  EVIDENCE,
  LITERATURE_VAULT,
  RELATED_VAULT,
  SOURCE,
} from "../support/graph";

test.describe("Discourse Context panel", () => {
  test.use({ vaultFiles: LITERATURE_VAULT });

  test("open it, add a relation, remove it", async ({
    obsidian,
    page,
    step,
  }) => {
    const context = discourseContext(page);

    await step("Open an evidence note and its Discourse Context", async () => {
      await openNote(page, `${EVIDENCE}.md`);
      await openDiscourseContext(page);
      await expect(context).toContainText("Evidence");
      await expect(context).toContainText("Relationships");
    });

    const addSupports = async (): Promise<void> => {
      await addRelation(discourseContext(page), {
        relation: "supports",
        search: "Heat",
        node: CLAIM,
      });
      await expectNotice(page, "Successfully added supports");
      await expect
        .poll(() => readRelations(obsidian))
        .toEqual([{ source: EVIDENCE, type: "rel_sup", destination: CLAIM }]);
    };
    const removeLast = async (label: string): Promise<void> => {
      await context.getByTitle("Delete relationship").click();
      await expectNotice(page, `Successfully removed ${label}`);
      await expect(context).not.toContainText("Current Relationships");
      await expect(context.getByRole("link", { name: CLAIM })).toHaveCount(0);
      await expect(context.getByTitle("Delete relationship")).toHaveCount(0);
      await expect.poll(() => readRelations(obsidian)).toEqual([]);
    };

    await step("Add: this evidence supports the claim", addSupports);
    await step("The panel lists it under the evidence", async () => {
      await expect(context).toContainText("supports");
      await expect(context).not.toContainText("is supported by");
      await expect(context.getByRole("link", { name: CLAIM })).toBeVisible();
    });

    await step("Remove supports on its own", () => removeLast("supports"));
    await step("Remove supports and keep opposes", async () => {
      await addSupports();
      await addRelation(context, {
        relation: "opposes",
        search: "Heat",
        node: CLAIM,
      });
      await expectNotice(page, "Successfully added opposes");
      const supports = context.locator("li", { hasText: "supports" });
      await supports.getByTitle("Delete relationship").click();
      await expectNotice(page, "Successfully removed supports");
      await expect(supports).toHaveCount(0);
      await expect(context).toContainText("opposes");
      await expect
        .poll(() => readRelations(obsidian))
        .toEqual([{ source: EVIDENCE, type: "rel_opp", destination: CLAIM }]);
    });
    await step("Remove the last relation", () => removeLast("opposes"));
  });

  test("add the same relation from the claim's side", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Open the claim and its Discourse Context", async () => {
      await openNote(page, `${CLAIM}.md`);
      await openDiscourseContext(page);
    });
    await step("Add: this claim is supported by the evidence", async () => {
      await addRelation(discourseContext(page), {
        relation: "is supported by",
        search: "heatwave",
        node: EVIDENCE,
      });
      await expect
        .poll(() => readRelations(obsidian))
        .toEqual([{ source: EVIDENCE, type: "rel_sup", destination: CLAIM }]);
    });
  });
});

test.describe("Tidy up notes that have relations", () => {
  test.use({ vaultFiles: { ...RELATED_VAULT, "Archive/Old.md": "Old" } });

  test("a renamed and moved claim keeps its relations", async ({
    obsidian,
    page,
    step,
  }) => {
    const renamed = "CLM - Warm water bleaches corals";
    const inList = (file: string) =>
      page.locator(`.nav-file-title[data-path="${file}"]`);

    // In 1.16 navigating away from a node in the same tab can fail.
    const openInNewTab = async (file: string): Promise<void> => {
      await page.keyboard.press("ControlOrMeta+t");
      await openNote(page, file);
    };
    const context = discourseContext(page);

    await step("Look at the relation from the evidence", async () => {
      await openNote(page, `${EVIDENCE}.md`);
      await openDiscourseContext(page);
      await expect(context.getByRole("link", { name: CLAIM })).toBeVisible();
    });
    await step("Rename the claim", async () => {
      await openInNewTab(`${CLAIM}.md`);
      await page.keyboard.press("F2");
      const title = page.locator(
        ".workspace-leaf.mod-active .inline-title:focus",
      );
      await title.fill(renamed);
      await title.press("Enter");
      await expect(inList(`${renamed}.md`)).toBeVisible();
    });
    await step("Drag it into a folder", async () => {
      await inList(`${renamed}.md`).dragTo(
        page.locator('.nav-folder-title[data-path="Archive"]'),
      );
      await expect
        .poll(() => readVaultFile(obsidian, `Archive/${renamed}.md`))
        .toContain("Warm water.");
      expect(readVaultFile(obsidian, `${CLAIM}.md`)).toBe("");
    });
    await step("The evidence still supports it, by its new name", async () => {
      await openInNewTab(`${EVIDENCE}.md`);
      await expect(context).toContainText("supports");
      await expect(context.getByRole("link", { name: renamed })).toBeVisible();
      expect(
        readVaultFile(obsidian, "relations.json"),
        "relations.json after the move",
      ).not.toBe("");
      expect(readRelations(obsidian)).toEqual([
        { source: EVIDENCE, type: "rel_sup", destination: renamed },
      ]);
    });
  });
});

test.describe("Follow a relation", () => {
  test.use({ vaultFiles: RELATED_VAULT });

  test("follow the claim link unless finishPopoverEdit blocks it on 1.16+", async ({
    obsidian,
    page,
    step,
  }) => {
    const context = discourseContext(page);
    await step("Open an evidence note and its relations", async () => {
      await openNote(page, `${EVIDENCE}.md`);
      await openDiscourseContext(page);
      await expect(context).toContainText("supports");
    });
    await step(
      "Follow the claim link and check the saved relation",
      async () => {
        const hasBug = await isObsidianAtLeast(page, "1.16");
        const errors = obsidian.consoleErrors.length;
        await context.getByRole("link", { name: CLAIM }).click();
        const title = page.locator(
          ".workspace-leaf.mod-active .view-header-title",
        );
        // Other host diagnostics are attachments. Uncaught plugin errors fail every step.
        const navigationErrors = (): string[] =>
          obsidian.consoleErrors
            .slice(errors)
            .filter((message) => message.includes("finishPopoverEdit"));
        if (hasBug)
          await expect
            .poll(
              async () =>
                navigationErrors().length > 0 ||
                (await title.textContent()) === CLAIM,
            )
            .toBe(true);
        const blocked = hasBug && navigationErrors().length > 0;
        if (blocked) {
          const expected = [
            expect.stringMatching(
              /TypeError: .*finishPopoverEdit is not a function/,
            ),
          ];
          expect(navigationErrors()).toEqual(expected);
          // The original title is already visible while the panel is updating.
          await page.waitForTimeout(500);
          await expect(title).toHaveText(EVIDENCE);
          await expect(
            context.locator(".current-relationships > ul > li"),
          ).toHaveCount(1);
          await expect(context).toContainText("supports");
          await expect(context).not.toContainText("is supported by");
          await expect(context.getByRole("link")).toHaveText([CLAIM]);
          await expect(
            context.getByRole("link", { name: CLAIM }),
          ).toBeVisible();
          expect(navigationErrors()).toEqual(expected);
        } else {
          await expect(title).toHaveText(CLAIM);
          await expect(context).toContainText("is supported by");
          await expect(
            context.getByRole("link", { name: EVIDENCE }),
          ).toBeVisible();
        }
        expect(readRelations(obsidian)).toEqual([
          { source: EVIDENCE, type: "rel_sup", destination: CLAIM },
        ]);
        if (hasBug) {
          if (!blocked) expect(navigationErrors()).toEqual([]);
          knownBug(
            "finishPopoverEdit blocks navigation in Obsidian 1.16+",
            !blocked,
          );
        }
      },
    );
  });
});

test.describe("Relation badge on links", () => {
  test.use({
    vaultFiles: {
      ...LITERATURE_VAULT,
      "Notes.md": `First line\n\nSee [[${CLAIM}]] for more.\n\nLast line`,
    },
  });

  test(
    "open a linked node's relations from its badge",
    FOLLOWS_DESIGN,
    async ({ page, step }) => {
      await step("Each link to a node carries a relation count", async () => {
        await openNote(page, "Notes.md");
        await editorLine(page, "Last line").click();
        await expect(page.locator(".dg-discourse-context-badge")).toHaveText(
          "0",
        );
      });
      await step("Click it: the claim has no relations yet", async () => {
        await page.locator(".dg-discourse-context-badge").click();
        await expect(
          page.getByText("No discourse relation found"),
        ).toBeVisible();
      });
      await step("Add one in place: the count goes up", async () => {
        await addRelation(page, {
          relation: "is supported by",
          search: "heatwave",
          node: EVIDENCE,
        });
        await expectNotice(page, "Successfully added");
        await expect(page.locator(".dg-discourse-context-badge")).toHaveText(
          "1",
        );
      });
    },
  );
});

test.describe("Relate a node while creating it", () => {
  test.use({
    vaultFiles: {
      ...LITERATURE_VAULT,
      [`${SOURCE}.md`]:
        "---\nnodeTypeId: node_src\n---\nFirst line\n\nCover fell by half\n",
    },
  });

  test.beforeEach(({ obsidian }) => {
    expect(readVault(obsidian).has("relations.json")).toBe(false);
  });

  test(
    "evidence made inside a source is derived from it",
    FOLLOWS_DESIGN,
    async ({ obsidian, page, step }) => {
      await step("Select a line in the source note", async () => {
        await openNote(page, `${SOURCE}.md`);
        await selectLine(page, "Cover fell by half");
        await runCommand(page, "Create discourse node");
      });
      await step("The dialog offers the relation to the source", async () => {
        const modal = nodeModal(page);
        await modal
          .locator("select")
          .first()
          .selectOption({ label: "Evidence" });
        await expect(modal).toContainText(`Relationship with`);
        await expect(
          modal.locator("select").nth(1).locator("option:checked"),
        ).toHaveText("has derivation");
        await submitNodeModal(page, {});
      });
      await step("Both the node and the relation are saved", async () => {
        await expectNodeOnDisk(obsidian, {
          file: "EVD - Cover fell by half.md",
          type: "Evidence",
        });
        await expect
          .poll(() => readVaultFile(obsidian, "relations.json"), {
            message: "The first derivation must create relations.json",
          })
          .not.toBe("");
        await expect
          .poll(() => readRelations(obsidian))
          .toEqual([
            {
              source: "EVD - Cover fell by half",
              type: "rel_der",
              destination: SOURCE,
            },
          ]);
      });
    },
  );

  test(
    "choosing “No relation” saves only the node",
    FOLLOWS_DESIGN,
    async ({ obsidian, page, step }) => {
      await step("Turn a line of the source into evidence", async () => {
        await openNote(page, `${SOURCE}.md`);
        await selectLine(page, "Cover fell by half");
        await runCommand(page, "Create discourse node");
        const modal = nodeModal(page);
        await modal
          .locator("select")
          .first()
          .selectOption({ label: "Evidence" });
        await modal
          .locator("select")
          .nth(1)
          .selectOption({ label: "No relation" });
        await submitNodeModal(page, {});
      });
      await step("The line links to the node, with no relation", async () => {
        await expect
          .poll(() => readVaultFile(obsidian, `${SOURCE}.md`))
          .toContain("[[EVD - Cover fell by half]]");
        // The dialog closes only after a relation is saved, so this is final.
        await expectNodeOnDisk(obsidian, {
          file: "EVD - Cover fell by half.md",
          type: "Evidence",
        });
        if (readVault(obsidian).has("relations.json"))
          expect(readRelations(obsidian)).toEqual([]);
      });
    },
  );
});
