import { env as runtime } from "node:process";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright/test";
import { expect, knownBug, test } from "../support/fixtures";
import {
  addRelation,
  canvasNode,
  waitForCanvas,
  type CanvasShape,
  expectCardLink,
  discourseContext,
  dragNoteToCanvas,
  drawStroke,
  expectNodeOnDisk,
  expectNotice,
  openDiscourseContext,
  openNewCanvas,
  openNote,
  quitObsidian,
  quitObsidianAtOnce,
  readCanvasShapes,
  readCanvasContent,
  readCanvasDocument,
  readPluginData,
  readRelations,
  readVault,
  readVaultFile,
  runCommand,
  setNodesFolder,
  submitNodeModal,
  writeVaultFile,
} from "../support/actions";
import type { ObsidianApp } from "../support/obsidianApp";
import { LAST_RELEASE } from "../support/environment";
import {
  CLAIM,
  EVIDENCE,
  PLUGIN_DATA_PATH,
  RELATED_VAULT,
} from "../support/graph";

const showCanvas = async (
  page: Page,
  kind: "discourse-node" | "draw" = "discourse-node",
): Promise<void> => {
  const card = page.locator(`.tl-shape[data-shape-type="${kind}"]`).first();
  // Retry dropped clicks during startup. In 1.16 the old tab can get stuck on a node.
  await expect(async () => {
    if (!(await card.isVisible())) {
      await page.keyboard.press("ControlOrMeta+t");
      await page.locator('.nav-file-title[data-path^="Canvas-"]').click();
    }
    await expect(card).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 20_000 });
};

const showRelation = async (page: Page): Promise<void> => {
  await openNote(page, `${EVIDENCE}.md`);
  // Obsidian opens the panel again by itself when it was open before.
  if (!(await discourseContext(page).isVisible()))
    await openDiscourseContext(page);
  await expect(discourseContext(page)).toContainText("supports");
  await expect(
    discourseContext(page).getByRole("link", { name: CLAIM }).first(),
  ).toBeVisible();
};

const checkStroke = (
  shape: CanvasShape | undefined,
  {
    y,
    mode = "complete",
  }: { y: number; mode?: "dragging" | "immediate" | "complete" },
): string => {
  expect(shape).toMatchObject({ type: "draw", x: 200, y, opacity: 1 });
  const segments = shape!.props.segments;
  expect(segments).toHaveLength(1);
  const points = segments![0]!.points;
  expect(Array.isArray(points)).toBe(true);
  expect(points[0]).toMatchObject({ x: 0, y: 0 });

  // Samples vary, but each must advance along the drag. The canvas rounds
  // coordinates to hundredths of a pixel relative to the stroke's origin.
  let previous = { x: 0, y: 0 };
  for (const point of points) {
    const { x, y } = point;
    expect(x).toBeGreaterThanOrEqual(previous.x);
    expect(y).toBeGreaterThanOrEqual(previous.y);
    expect(x).toBeLessThanOrEqual(220);
    expect(y).toBeLessThanOrEqual(60);
    expect(Math.abs(y - (x * 60) / 220)).toBeLessThanOrEqual(0.01);
    previous = point;
  }

  if (points.length > 1) expect(previous.x).toBeGreaterThan(0);
  const complete = shape!.props.isComplete;
  expect(typeof complete).toBe("boolean");
  if (mode !== "immediate") expect(complete).toBe(mode === "complete");
  const atEnd = previous.x === 220 && previous.y === 60;
  if (mode !== "immediate" || complete)
    expect(atEnd, "Missing stroke endpoint").toBe(true);
  if (complete) return "1/1 complete";
  return atEnd
    ? "0/1 complete (only the finish mark missing)"
    : "0/1 complete (end missing)";
};

test.describe("Nothing gets lost", () => {
  test.use({ vaultFiles: RELATED_VAULT });

  test("starting Obsidian changes no file", async ({
    obsidian,
    step,
    reopenVault,
  }) => {
    await step("The first start leaves every note as it was", () => {
      for (const [name, content] of Object.entries(RELATED_VAULT))
        if (name !== PLUGIN_DATA_PATH)
          expect(readVaultFile(obsidian, name), name).toBe(content);
    });
    const before = readVault(obsidian);
    expect(before.size, "notes, relations and settings").toBe(
      Object.keys(RELATED_VAULT).length,
    );
    await quitObsidian(obsidian);
    const again = await reopenVault();
    await step("Start again, look around, and wait", async () => {
      await openNote(again.page, `${EVIDENCE}.md`);
      await openDiscourseContext(again.page);
      await expect(discourseContext(again.page)).toContainText("supports");
      // Nothing should happen, so there is nothing to wait for.
      await again.page.waitForTimeout(5_000);
    });
    await step("Every file is exactly as it was", () => {
      const after = readVault(again);
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      // The plugin saves its settings at every start, with the same content.
      for (const [name, state] of before)
        if (name === PLUGIN_DATA_PATH)
          expect(after.get(name)?.text, name).toBe(state.text);
        else expect(after.get(name), name).toEqual(state);
    });
  });

  test("reopening a canvas resets only the card size to 400 × 112", async ({
    obsidian,
    page,
    step,
    reopenVault,
  }) => {
    await step("Drag a claim onto a new canvas", async () => {
      await openNewCanvas(page);
      await dragNoteToCanvas(page, { note: CLAIM, at: { x: 300, y: 300 } });
      await waitForCanvas(() =>
        expect(readCanvasShapes(obsidian)[0]?.props.nodeTypeId).toBe(
          "node_clm",
        ),
      );
      await page.waitForTimeout(2_000);
    });
    const before = readCanvasDocument(obsidian);
    const card = before.data.raw.records.find(
      ({ type }) => type === "discourse-node",
    );
    if (!card) throw new Error("No claim card on the canvas");
    expect(card.props).toMatchObject({ title: CLAIM, nodeTypeId: "node_clm" });
    expect([card.props.w, card.props.h]).not.toEqual([400, 112]);
    await quitObsidian(obsidian);
    const again = await reopenVault();
    await step("Start again and only look at it", async () => {
      await expect(canvasNode(again.page, "Heat stress")).toBeVisible();
      await again.page.waitForTimeout(5_000);
      const after = readCanvasDocument(again);
      knownBug("reopening resizes the card", isDeepStrictEqual(after, before));
      Object.assign(card.props, { w: 400, h: 112 });
      expect(after).toEqual(before);
    });
  });

  test("quitting before the next save leaves the stroke unfinished", async ({
    obsidian,
    page,
    step,
  }) => {
    await page.clock.install();
    await openNewCanvas(page);
    await step(
      "Let the drag save, then release and quit before the next save",
      async () => {
        let dragging: ReturnType<typeof readCanvasShapes> = [];
        await drawStroke(page, {
          from: { x: 200, y: 400 },
          to: { x: 420, y: 460 },
          beforeRelease: async () => {
            const check = (): void => {
              dragging = readCanvasShapes(obsidian);
              expect(dragging).toHaveLength(1);
              checkStroke(dragging[0], { y: 400, mode: "dragging" });
            };
            await waitForCanvas(check);
            // Freeze before mouse-up. Allow two frames afterwards, short of the 500 ms save.
            await page.clock.pauseAt(
              new Date((await page.evaluate(() => Date.now())) + 1000),
            );
            check();
          },
        });
        await page.clock.runFor(40);
        await quitObsidianAtOnce(obsidian);
        const saved = readCanvasShapes(obsidian);
        const complete = saved[0]?.props.isComplete === true;
        if (complete) dragging[0]!.props.isComplete = true;
        expect(saved).toEqual(dragging);
        knownBug(
          "quitting before the next save leaves the stroke unfinished",
          complete,
        );
      },
    );
  });

  test("a stroke right before quitting keeps an ordered prefix and reports whether it finished", async ({
    obsidian,
    page,
    step,
    reopenVault,
  }) => {
    const draw = (target: Page, y: number): Promise<void> =>
      drawStroke(target, { from: { x: 200, y }, to: { x: 420, y: y + 60 } });
    let first: CanvasShape | undefined;
    await step("Draw a line and wait until it is saved", async () => {
      await openNewCanvas(page);
      await draw(page, 160);
      await waitForCanvas(() => {
        const shapes = readCanvasShapes(obsidian);
        expect(shapes).toHaveLength(1);
        first = shapes[0];
        checkStroke(first, { y: 160 });
      });
    });
    await step("Draw another one and close the window", async () => {
      await draw(page, 280);
      await quitObsidian(obsidian);
      const saved = readCanvasShapes(obsidian);
      expect(saved).toHaveLength(2);
      expect(saved.find((s) => s.id === first?.id)).toEqual(first);
      checkStroke(
        saved.find((s) => s.y === 280),
        { y: 280 },
      );
    });
    const firstTwo = readCanvasShapes(obsidian);
    const again = await reopenVault();
    await step("Draw a third one and quit at once", async () => {
      await showCanvas(again.page, "draw");
      await draw(again.page, 400);
      // Otherwise a line that was never drawn would look like the bug below.
      await expect(
        again.page.locator('.tl-shape[data-shape-type="draw"]'),
      ).toHaveCount(3);
      await quitObsidianAtOnce(again);
      const shapes = readCanvasShapes(again);
      expect(shapes.filter(({ y }) => y !== 400)).toEqual(firstTwo);
      const last = shapes.filter(({ y }) => y === 400);
      expect(last).toHaveLength(1);
      const result = checkStroke(last[0], { y: 400, mode: "immediate" });
      console.log("Immediate quit: " + result);
    });
  });

  test("writing to a damaged relations file discards the old relation", async ({
    obsidian,
    step,
    reopenVault,
  }) => {
    const bug = "writing to a damaged file discards the old relation";
    const whole = readVaultFile(obsidian, "relations.json");
    // Half of the file, as after a sync conflict or a full disk.
    const damaged = whole.slice(0, whole.lastIndexOf('"created"'));
    await quitObsidian(obsidian);
    writeVaultFile(obsidian, { file: "relations.json", content: damaged });
    const again = await reopenVault();
    await step("Add a relation while the file is damaged", async () => {
      await openNote(again.page, `${EVIDENCE}.md`);
      await openDiscourseContext(again.page);
      expect(readVaultFile(again, "relations.json")).toBe(damaged);
      await addRelation(discourseContext(again.page), {
        relation: "opposes",
        search: "Heat",
        node: CLAIM,
      });
      const notice = again.page.locator(".notice").filter({
        hasText:
          /Successfully added opposes|Failed to add relationship: .*?(relations\.json|corrupt|JSON)/i,
      });
      await expect(notice).toBeVisible();
      if ((await notice.innerText()).startsWith("Failed")) {
        expect(readVaultFile(again, "relations.json")).toBe(damaged);
        knownBug(bug, true);
      }
    });
    await step(
      "Check the saved relation and look for the original",
      async () => {
        await again.page.waitForTimeout(2_000);
        const texts = [...readVault(again).values()].map(({ text }) => text);
        const saved = readRelations(again);
        const replacement = {
          source: EVIDENCE,
          type: "rel_opp",
          destination: CLAIM,
        };
        expect(saved).toContainEqual(replacement);
        const kept = texts.some((text) => text.includes("relation_1"));
        const original = {
          source: EVIDENCE,
          type: "rel_sup",
          destination: CLAIM,
        };
        if (saved.length > 1) {
          expect(saved).toHaveLength(2);
          expect(saved).toContainEqual(original);
        }
        knownBug(bug, kept || saved.length === 2);
      },
    );
  });
});

test.describe("From the last release and back", () => {
  test.use({ vaultFiles: RELATED_VAULT, pluginVersion: LAST_RELEASE });

  test("a vault from the last release opens, and goes back", async ({
    obsidian,
    page,
    step,
    reopenVault,
  }) => {
    test.skip(
      runtime.DG_E2E_SAME_RELEASE === "1",
      "The tested and baseline releases are identical.",
    );
    await step(`In ${LAST_RELEASE}: a setting, a claim, a canvas`, async () => {
      await setNodesFolder(obsidian, "Graph");
      await runCommand(page, "Create discourse node");
      await submitNodeModal(page, {
        type: "Claim",
        title: "Reefs recover",
      });
      await expectNodeOnDisk(obsidian, {
        file: "Graph/CLM - Reefs recover.md",
        type: "Claim",
      });
      await openNewCanvas(page);
      await dragNoteToCanvas(page, { note: CLAIM, at: { x: 300, y: 300 } });
      await waitForCanvas(() =>
        expect(readCanvasShapes(obsidian)[0]?.props.nodeTypeId).toBe(
          "node_clm",
        ),
      );
      await openNote(page, `${EVIDENCE}.md`);
    });
    const before = readVault(obsidian);
    const settingsBefore = readPluginData(obsidian);
    expect(readVaultFile(obsidian, "relations.json")).not.toBe("");
    const relationsBefore = readRelations(obsidian);
    expect(relationsBefore).toHaveLength(1);
    const shapesBefore = readCanvasContent(obsidian);
    expect(shapesBefore).toHaveLength(1);
    const card = shapesBefore[0]!;
    expect(card.props.title).toBe(CLAIM);
    expectCardLink(obsidian, card);
    const question = "Graph/QUE - Can reefs adapt.md";
    let questionText = "";
    const checkOriginals = (app: ObsidianApp): void => {
      for (const [name, { text }] of before)
        if (name.endsWith(".md") && !name.startsWith("Canvas-"))
          expect(readVaultFile(app, name), name).toBe(text);
      expect(readCanvasContent(app)).toContainEqual(card);
      expectCardLink(app, card);
      if (questionText)
        expect(readVaultFile(app, question), question).toBe(questionText);
    };

    await quitObsidian(obsidian);
    const tested = await reopenVault();
    await step("In the new version: everything is there", async () => {
      await showCanvas(tested.page);
      await showRelation(tested.page);
      expect(readPluginData(tested)).toMatchObject(settingsBefore);
      checkOriginals(tested);
      expect(readVaultFile(tested, "relations.json")).toBe(
        before.get("relations.json")?.text,
      );
      expect(readCanvasContent(tested)).toEqual(shapesBefore);
    });
    await step("In the new version: add to all of it", async () => {
      await showCanvas(tested.page);
      await drawStroke(tested.page, {
        from: { x: 200, y: 460 },
        to: { x: 420, y: 520 },
      });
      await waitForCanvas(() => {
        const draw = readCanvasShapes(tested).find(
          (shape) => shape.type === "draw",
        );
        checkStroke(draw, { y: 460 });
      });
      await showRelation(tested.page);
      await addRelation(discourseContext(tested.page), {
        relation: "opposes",
        search: "Heat",
        node: CLAIM,
      });
      await expectNotice(tested.page, "Successfully added opposes");
      await runCommand(tested.page, "Create discourse node");
      await submitNodeModal(tested.page, {
        type: "Question",
        title: "Can reefs adapt",
      });
      questionText = await expectNodeOnDisk(tested, {
        file: question,
        type: "Question",
      });
    });

    const checkEdits = (app: ObsidianApp): void => {
      checkOriginals(app);
      const relations = readRelations(app);
      expect(relations).toHaveLength(2);
      expect(relations).toEqual(
        expect.arrayContaining([
          ...relationsBefore,
          { source: EVIDENCE, type: "rel_opp", destination: CLAIM },
        ]),
      );
    };
    checkEdits(tested);
    const shapesAfter = readCanvasContent(tested);
    expect(shapesAfter).toHaveLength(2);
    await quitObsidian(tested);
    const back = await reopenVault({ pluginVersion: LAST_RELEASE });
    await step(`Back in ${LAST_RELEASE}: old and new are there`, async () => {
      await showCanvas(back.page);
      await expect(
        back.page.locator('.tl-shape[data-shape-type="draw"]'),
      ).toHaveCount(1);
      await showRelation(back.page);
      await expect(discourseContext(back.page)).toContainText("opposes");
      expect(
        readVaultFile(back, "relations.json"),
        "relations.json after downgrade",
      ).not.toBe("");
      checkEdits(back);
      expect(readPluginData(back)).toMatchObject(settingsBefore);
      expect(readCanvasContent(back)).toEqual(shapesAfter);
      await runCommand(back.page, "Create discourse node");
      await submitNodeModal(back.page, {
        type: "Claim",
        title: "Still fine",
      });
      await expectNodeOnDisk(back, {
        file: "Graph/CLM - Still fine.md",
        type: "Claim",
      });
    });
  });
});
