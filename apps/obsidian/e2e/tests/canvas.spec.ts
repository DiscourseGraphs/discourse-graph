import { expect, knownBug, FOLLOWS_DESIGN, test } from "../support/fixtures";
import {
  canvasNode,
  dragCanvasRelation,
  dragNoteToCanvas,
  expectNodeOnDisk,
  nodeModal,
  openNewCanvas,
  placeCanvasNode,
  readCanvas,
  readCanvasDocument,
  readVault,
  readCanvasShapes,
  readPluginData,
  readRelations,
  readVaultFile,
  runCommand,
  submitNodeModal,
} from "../support/actions";
import { CLAIM, LITERATURE_VAULT, nodeNote } from "../support/graph";
import type { ObsidianApp } from "../support/obsidianApp";

const expectArrow = async (
  app: ObsidianApp,
  [source, type, destination]: [string, string, string],
): Promise<void> => {
  await expect
    .poll(() => readRelations(app))
    .toEqual([{ source, type, destination }]);
  await expect
    .poll(() => {
      const { records } = readCanvasDocument(app).data.raw;
      const arrow = records.find(
        (r) => r.typeName === "shape" && r.type === "discourse-relation",
      );
      if (!arrow) return;
      const end = (terminal: string) => {
        const binding = records.find(
          (r) => r.fromId === arrow.id && r.props.terminal === terminal,
        );
        return records.find((r) => r.id === binding?.toId)?.props.title;
      };
      return [end("start"), arrow.props.relationTypeId, end("end")];
    })
    .toEqual([source, type, destination]);
};

test.describe("Canvas", () => {
  test.use({ vaultFiles: LITERATURE_VAULT });

  test("open a canvas, add nodes, connect them", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Create a new Discourse Graph canvas", async () => {
      await openNewCanvas(page);
    });

    await step("Add a new piece of evidence", async () => {
      await placeCanvasNode(page, {
        type: "Evidence",
        at: { x: 120, y: 200 },
      });
      await submitNodeModal(page, { title: "Cover halved" });
      await expect(canvasNode(page, "Cover halved")).toBeVisible();
      await expectNodeOnDisk(obsidian, {
        file: "EVD - Cover halved.md",
        type: "Evidence",
      });
    });

    await step("Drag in a claim that already exists", async () => {
      await dragNoteToCanvas(page, { note: CLAIM, at: { x: 480, y: 420 } });
      await expect(canvasNode(page, "Heat stress")).toBeVisible();
    });

    await step("Drag from the evidence to the claim: supports", async () => {
      await dragCanvasRelation(page, {
        from: "Cover halved",
        to: "Heat stress",
      });
      await page
        .locator(".tldraw__editor")
        .getByRole("button", { name: "supports", exact: true })
        .last()
        .click();
    });

    await step("The arrow is saved in the canvas and the graph", async () => {
      await expectArrow(obsidian, ["EVD - Cover halved", "rel_sup", CLAIM]);
    });

    await step("Select the claim: its panel shows the relation", async () => {
      // Forced, because tldraw handles the click on a layer above its shapes.
      // Off centre, because the end of the selected arrow is in the middle.
      await canvasNode(page, "Heat stress").click({
        force: true,
        position: { x: 20, y: 50 },
      });
      const panel = page.locator(".tldraw__editor li", {
        hasText: "is supported by",
      });
      await expect(panel).toContainText("EVD - Cover halved");
      await expect(
        panel.getByTitle("Remove this relation from canvas"),
      ).toBeVisible();
    });

    await step("Switch to Markdown and back: nothing is lost", async () => {
      await runCommand(page, "Switch to discourse markdown edit");
      await expect(page.locator(".tl-canvas")).toHaveCount(0);
      await runCommand(page, "Switch to Discourse Graph canvas view");
      await expect(canvasNode(page, "Cover halved")).toBeVisible();
      await expect(canvasNode(page, "Heat stress")).toBeVisible();
      await expect(
        page.locator('.tl-shape[data-shape-type="discourse-relation"]'),
      ).toHaveCount(1);
    });
  });

  test(
    "create a relation type while connecting two nodes",
    FOLLOWS_DESIGN,
    async ({ obsidian, page, step }) => {
      await step("Put two claims on a canvas", async () => {
        await openNewCanvas(page);
        await placeCanvasNode(page, { type: "Claim", at: { x: 120, y: 200 } });
        await submitNodeModal(page, { title: "Reefs adapt" });
        await placeCanvasNode(page, { type: "Claim", at: { x: 480, y: 420 } });
        await submitNodeModal(page, { title: "Reefs collapse" });
      });
      await step("Connect them: no relation type is allowed yet", async () => {
        await dragCanvasRelation(page, {
          from: "Reefs adapt",
          to: "Reefs collapse",
        });
        await page.getByRole("button", { name: "Create new" }).click();
      });
      await step("Create the relation type “contradicts”", async () => {
        const modal = page.locator(".modal").last();
        await modal.getByPlaceholder(/^Label/).fill("contradicts");
        await modal.getByPlaceholder(/^Complement/).fill("is contradicted by");
        await modal.getByRole("button", { name: "Continue" }).click();
        await expect
          .poll(() =>
            readPluginData(obsidian).relationTypes.map(({ label }) => label),
          )
          .toContain("contradicts");
        await page
          .locator(".tldraw__editor")
          .getByRole("button", { name: "contradicts", exact: true })
          .last()
          .click();
        const type = readPluginData(obsidian).relationTypes.find(
          (r) => r.label === "contradicts",
        )!;
        await expectArrow(obsidian, [
          "CLM - Reefs adapt",
          type.id,
          "CLM - Reefs collapse",
        ]);
      });
    },
  );
});

test.describe("Canvas reuse", () => {
  // A new node gets an ID on first use. Seed one to check identity across reuse.
  test.use({
    vaultFiles: {
      ...LITERATURE_VAULT,
      [`${CLAIM}.md`]: nodeNote("node_clm", "Original note.", "inst_claim"),
    },
  });

  test(
    "reuse an existing node from the create dialog",
    FOLLOWS_DESIGN,
    async ({ obsidian, page, step }) => {
      const files = (): string[] => [...readVault(obsidian).keys()].sort();
      const claim = readVaultFile(obsidian, `${CLAIM}.md`);
      await step(
        "Add a claim and type the name of an existing one",
        async () => {
          await openNewCanvas(page);
          await placeCanvasNode(page, {
            type: "Claim",
            at: { x: 300, y: 300 },
          });
          const title = nodeModal(page).locator("textarea");
          await title.pressSequentially("Heat");
          await expect(title).toHaveValue("Heat");
        },
      );
      await step("Select the existing claim and confirm", async () => {
        const before = files();
        const modal = nodeModal(page);
        const title = modal.locator("textarea");
        // The canvas takes focus briefly. Wait out the dialog's delayed blur
        // before refocusing, so broken search cannot pass as a focus problem.
        await page.waitForTimeout(500);
        const suggestions = modal.locator(".suggestion-item");
        const initiallyHidden = (await suggestions.count()) === 0;
        if (initiallyHidden) {
          await title.press("Tab");
          await page.waitForTimeout(250);
          await title.click();
        }
        await suggestions.filter({ hasText: CLAIM }).click({ timeout: 5000 });
        await expect(title).toHaveValue(CLAIM);
        await submitNodeModal(page, {});
        await expect(canvasNode(page, "Heat stress")).toBeVisible();
        await expect.poll(() => readCanvas(obsidian)).toContain(`[[${CLAIM}]]`);
        await expect
          .poll(() => readCanvasShapes(obsidian))
          .toMatchObject([
            {
              type: "discourse-node",
              props: { title: CLAIM, nodeTypeId: "node_clm" },
            },
          ]);
        const [card] = readCanvasShapes(obsidian);
        const block = card?.props.src?.split(".").at(-1);
        expect(readCanvas(obsidian)).toContain(`[[${CLAIM}]]\n^${block}`);
        expect(files()).toEqual(before);
        expect(readVaultFile(obsidian, `${CLAIM}.md`)).toBe(claim);
        expect(
          initiallyHidden,
          knownBug("canvas suggestions need a second focus"),
        ).toBe(true);
      });
    },
  );
});
