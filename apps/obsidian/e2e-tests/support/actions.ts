import fs from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "playwright/test";
import { parse } from "yaml";
import { PLUGIN_DATA_PATH } from "./graph";
import type { ObsidianApp } from "./obsidianApp";

export type NodeTypeName = "Question" | "Claim" | "Evidence" | "Source";

export const DEFAULT_NODE_TYPES: { name: NodeTypeName; prefix: string }[] = [
  { name: "Question", prefix: "QUE - " },
  { name: "Claim", prefix: "CLM - " },
  { name: "Evidence", prefix: "EVD - " },
  { name: "Source", prefix: "@" },
];

type PluginData = {
  nodesFolderPath?: string;
  nodeTypes: {
    id: string;
    name: string;
    format: string;
    template?: string;
    folderPath?: string;
  }[];
  relationTypes: { id: string; label: string; complement: string }[];
  discourseRelations: {
    sourceId: string;
    destinationId: string;
    relationshipTypeId: string;
  }[];
};

export const readVaultFile = (
  { vaultPath }: ObsidianApp,
  file: string,
): string => {
  const filePath = path.join(vaultPath, file);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
};

/** Changes a file from outside, as a sync program does. Quit Obsidian first. */
export const writeVaultFile = (
  { vaultPath }: ObsidianApp,
  { file, content }: { file: string; content: string },
): void => fs.writeFileSync(path.join(vaultPath, file), content);

/** Reads again when Obsidian is halfway through writing the file. */
const readVaultJson = <T>(obsidian: ObsidianApp, file: string): T => {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      return JSON.parse(readVaultFile(obsidian, file)) as T;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
};

export const readPluginData = (obsidian: ObsidianApp): PluginData =>
  readVaultJson(obsidian, PLUGIN_DATA_PATH);

type NodeFields = { nodeInstanceId?: string; nodeTypeId?: string };
export const nodeFields = (text: string): NodeFields => {
  const yaml = /^---\r?\n([\s\S]*?)^---\r?$/m.exec(text);
  if (!yaml || yaml.index !== 0) return {};
  return (parse(yaml[1]!) as NodeFields | null) ?? {};
};

const readNoteNames = (obsidian: ObsidianApp): Map<string, string> => {
  const names = new Map<string, string>();
  const files = fs.readdirSync(obsidian.vaultPath, {
    recursive: true,
    encoding: "utf8",
  });
  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const { nodeInstanceId: id } = nodeFields(readVaultFile(obsidian, file));
    if (!id) continue;
    if (typeof id !== "string" || names.has(id))
      throw new Error("Invalid or duplicate nodeInstanceId in " + file);
    names.set(id, path.basename(file, ".md"));
  }
  return names;
};

type SavedRelation = { source: string; type: string; destination: string };

/** Every saved relation, with note names for its two ends. */
export const readRelations = (obsidian: ObsidianApp): SavedRelation[] => {
  const { relations, version, lastModified } = readVaultJson<{
    version: number;
    lastModified: number;
    relations: Record<string, SavedRelation & { id: string }>;
  }>(obsidian, "relations.json");
  if (
    typeof version !== "number" ||
    typeof lastModified !== "number" ||
    !relations ||
    typeof relations !== "object" ||
    Array.isArray(relations)
  )
    throw new Error("Invalid relations.json");
  const names = readNoteNames(obsidian);
  const resolve = (id: string): string => {
    const name = names.get(id);
    if (!name) throw new Error("Unknown relation endpoint: " + id);
    return name;
  };
  return Object.entries(relations).map(
    ([key, { id, source, type, destination }]) => {
      if (!key || id !== key) throw new Error("Mismatched relation ID: " + key);
      return {
        source: resolve(source),
        type,
        destination: resolve(destination),
      };
    },
  );
};

export const expectRelations = (
  app: ObsidianApp,
  expected: SavedRelation[],
): Promise<void> => {
  const check = (): void => expect(readRelations(app)).toEqual(expected);
  return expect(check).toPass({ timeout: 20_000 });
};

export const getNodeTypeId = (obsidian: ObsidianApp, name: string): string => {
  const nodeType = readPluginData(obsidian).nodeTypes.find(
    (candidate) => candidate.name === name,
  );
  if (!nodeType) throw new Error(`No node type named "${name}" in data.json.`);
  if (typeof nodeType.id !== "string" || !nodeType.id.trim())
    throw new Error(`Missing ID for node type "${name}" in data.json.`);
  return nodeType.id;
};

export const expectNodeOnDisk = async (
  obsidian: ObsidianApp,
  { file, type }: { file: string; type: string },
): Promise<string> => {
  const id = getNodeTypeId(obsidian, type);
  let snapshot = "";
  await expect(() => {
    snapshot = readVaultFile(obsidian, file);
    expect(nodeFields(snapshot).nodeTypeId, file).toBe(id);
  }).toPass({ timeout: 20_000 });
  return snapshot;
};

export const isObsidianAtLeast = async (
  page: Page,
  version: string,
): Promise<boolean> => {
  const userAgent = await page.evaluate(() => navigator.userAgent);
  const running = /obsidian\/([\d.]+)/i.exec(userAgent)?.[1];
  if (!running) throw new Error(`No Obsidian version in "${userAgent}".`);
  return running.localeCompare(version, "en", { numeric: true }) >= 0;
};

export const openNote = async (page: Page, file: string): Promise<void> => {
  // Right after a start, Obsidian brings its old tabs back and drops a click
  // that comes meanwhile, so click again until the note is open.
  await expect(async () => {
    await page.locator(`.nav-file-title[data-path="${file}"]`).click();
    await expect(
      page.locator(".workspace-leaf.mod-active .view-header-title"),
    ).toHaveText(path.basename(file, ".md"), { timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
};

export const runCommand = async (page: Page, name: string): Promise<void> => {
  await page.keyboard.press("Control+p");
  await page.locator(".prompt-input").fill(name);
  const command = page
    .locator(".prompt .suggestion-item")
    .filter({ hasText: new RegExp(`^Discourse Graph:?\\s*${name}$`) });
  await command.click();
  // Some commands open another prompt, so wait for this list to go instead.
  await expect(command).toHaveCount(0);
};

export const editorLine = (page: Page, text: string): Locator =>
  page
    .locator(".workspace-leaf.mod-active .cm-line")
    .filter({ hasText: text })
    .first();

export const selectLine = async (page: Page, text: string): Promise<void> => {
  await editorLine(page, text).click({
    clickCount: 3,
    position: { x: 20, y: 10 },
  });
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString().trim()))
    .toBe(text);
};

export const chooseFromSubmenu = async (
  page: Page,
  { menuItem, choice }: { menuItem: string; choice: string },
): Promise<void> => {
  await page.locator(".menu-item").filter({ hasText: menuItem }).click();
  await page
    .locator(".menu")
    .last()
    .locator(".menu-item")
    .filter({ hasText: new RegExp(`^${choice}$`) })
    .click();
};

export const expectNotice = async (page: Page, text: string): Promise<void> => {
  await expect(
    page.locator(".notice").filter({ hasText: text }).first(),
  ).toBeVisible();
};

export const nodeModal = (page: Page): Locator =>
  page.locator(".modal").filter({ hasText: /(Create|Modify) discourse node/ });

export const settingRow = (scope: Locator, name: string): Locator =>
  scope.locator(".setting-item").filter({ hasText: new RegExp(`^${name}`) });

export const submitNodeModal = async (
  page: Page,
  { title, type }: { title?: string; type?: string },
): Promise<void> => {
  const modal = nodeModal(page);
  await expect(modal).toBeVisible();
  if (type) await modal.locator("select").first().selectOption({ label: type });
  if (title) await modal.locator("textarea").fill(title);
  await modal.getByRole("button", { name: "Confirm" }).click();
  await expect(modal).toHaveCount(0);
};

export const openPluginSettings = async (
  page: Page,
  tab: "General" | "Node types" | "Relation types" | "Discourse relations",
): Promise<Locator> => {
  await runCommand(page, "Open Discourse Graphs settings");
  const settings = page.locator(".modal.mod-settings .vertical-tab-content");
  await settings.getByRole("button", { name: tab, exact: true }).click();
  return settings;
};

export const closeSettings = async (page: Page): Promise<void> => {
  const settings = page.locator(".modal.mod-settings");
  // Obsidian 1.16 moved the close button and gave it a new class.
  await settings
    .locator("..")
    .locator(".modal-close-button, .modal-header-button:has(svg.lucide-x)")
    .first()
    .click();
  await expect(settings).toHaveCount(0);
};

export const setNodesFolder = async (
  app: ObsidianApp,
  folder: string,
): Promise<void> => {
  const settings = await openPluginSettings(app.page, "General");
  const input = settingRow(
    settings,
    "Default discourse nodes folder path",
  ).locator("input");
  await input.fill(folder);
  await input.blur();
  await expect.poll(() => readPluginData(app).nodesFolderPath).toBe(folder);
  await closeSettings(app.page);
};

export const discourseContext = (page: Page): Locator =>
  page.locator('.workspace-leaf-content[data-type="discourse-context-view"]');

export const openDiscourseContext = async (page: Page): Promise<Locator> => {
  await page
    .locator('.side-dock-ribbon-action[aria-label*="discourse context"]')
    .click();
  const context = discourseContext(page);
  await expect(context).toBeVisible();
  return context;
};

export const addRelation = async (
  form: Page | Locator,
  {
    relation,
    search,
    node,
  }: { relation: string; search: string; node: string },
): Promise<void> => {
  const page = "page" in form ? form.page() : form;
  await form.getByRole("button", { name: "Add a new relation" }).click();
  await form.getByRole("combobox").selectOption({ label: relation });
  await form.getByPlaceholder(/Search nodes/).pressSequentially(search);
  await page
    .locator(".suggestion-container .suggestion-item")
    .filter({ hasText: node })
    // The search box can stack several copies of the same list. Forced, so the
    // click lands on whichever copy is on top, as a user's would.
    .last()
    .click({ force: true });
  await form.getByRole("button", { name: "Confirm" }).click();
};

/**
 * Answers open and save dialogs for the rest of this page’s lifetime. The dialog belongs to the
 * operating system, so it is the one thing these tests cannot click.
 */
export const answerFileDialog = async (
  page: Page,
  filePath: string,
): Promise<void> => {
  await page.evaluate((chosenPath) => {
    type Remote = Record<PropertyKey, unknown>;
    const electron = (
      window as unknown as { require: (name: string) => { remote: Remote } }
    ).require("electron");
    const dialog = {
      showSaveDialog: () =>
        Promise.resolve({ canceled: false, filePath: chosenPath }),
      showOpenDialog: () =>
        Promise.resolve({ canceled: false, filePaths: [chosenPath] }),
    };
    electron.remote = new Proxy(electron.remote, {
      get: (target, key) => (key === "dialog" ? dialog : target[key]),
    });
  }, filePath);
};

export const canvasNode = (page: Page, title: string): Locator =>
  page
    .locator('.tl-shape[data-shape-type="discourse-node"]')
    .filter({ hasText: title });

const getCenter = async (
  locator: Locator,
): Promise<{ x: number; y: number }> => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected the element to be visible.");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

export const openNewCanvas = async (page: Page): Promise<void> => {
  await runCommand(page, "Create new Discourse Graph canvas");
  await expect(page.locator(".tl-canvas")).toBeVisible();
};

export const dragNoteToCanvas = async (
  page: Page,
  { note, at }: { note: string; at: { x: number; y: number } },
): Promise<void> => {
  const canvas = page.locator(".tl-canvas");
  // Obsidian draws its file list again after a change, and then a drag that is
  // just starting stops. A note that is dropped has to arrive the first time.
  await expect(async () => {
    await page.mouse.up();
    await page.locator(`.nav-file-title[data-path="${note}.md"]`).hover();
    await page.mouse.down();
    await canvas.hover({ position: at, force: true });
    await expect(page.locator(".drag-ghost")).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await canvas.hover({ position: at, force: true });
  await page.mouse.up();
};

export const placeCanvasNode = async (
  page: Page,
  { type, at }: { type: string; at: { x: number; y: number } },
): Promise<void> => {
  await page.getByTestId("tools.discourse-node").click();
  await page
    .locator("button[data-dg_node_type_id]")
    .filter({ hasText: type })
    .click();
  await page.locator(".tl-canvas").click({ position: at });
  await expect(nodeModal(page)).toBeVisible();
};

export const dragCanvasRelation = async (
  page: Page,
  { from, to }: { from: string; to: string },
): Promise<void> => {
  // Forced, because tldraw handles the click on a layer above its shapes.
  await canvasNode(page, from).click({ force: true });
  const dots = page.locator(".tldraw__editor .cursor-crosshair");
  await expect(dots).toHaveCount(4);
  const start = await getCenter(dots.first());
  const end = await getCenter(canvasNode(page, to));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, {
    steps: 8,
  });
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText("Relation type", { exact: true })).toBeVisible();
};

export const readCanvas = ({ vaultPath }: ObsidianApp): string => {
  const file = fs
    .readdirSync(vaultPath)
    .find((name) => /^Canvas-.*\.md$/.test(name));
  return file ? fs.readFileSync(path.join(vaultPath, file), "utf8") : "";
};

export const drawStroke = async (
  page: Page,
  {
    from,
    to,
    beforeRelease,
  }: {
    from: { x: number; y: number };
    to: { x: number; y: number };
    beforeRelease?: () => Promise<void>;
  },
): Promise<void> => {
  const box = await page.locator(".tl-canvas").boundingBox();
  if (!box) throw new Error("Expected an open canvas.");
  // A click would leave a dot when the draw tool is still on.
  await page.locator(".tl-container").first().focus();
  await page.keyboard.press("d");
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 6 });
  await beforeRelease?.();
  await page.mouse.up();
};

export const waitForCanvas = (check: () => void): Promise<void> =>
  expect(check).toPass({ timeout: 20_000 });

export type CanvasShape = {
  id: string;
  type: string;
  x: number;
  y: number;
  typeName: string;
  fromId?: string;
  toId?: string;
  props: {
    terminal?: string;
    src?: string;
    relationTypeId?: string;
    title?: string;
    nodeTypeId?: string;
    isComplete?: boolean;
    w?: number;
    h?: number;
    segments?: { points: { x: number; y: number }[] }[];
  };
};

/** The Markdown outside the embedded JSON and the persisted canvas itself.
 * Pointer location and selection are per-window state. */
type CanvasData = { raw: { records: CanvasShape[] } };
export const readCanvasDocument = (
  obsidian: ObsidianApp,
): { markdown: string; data: CanvasData } => {
  const text = readCanvas(obsidian);
  const json =
    /!!!_START_OF_TLDRAW_DG_DATA__DO_NOT_CHANGE_THIS_PHRASE_!!!\s*([\s\S]*?)\s*!!!_END_OF_TLDRAW_DG_DATA__DO_NOT_CHANGE_THIS_PHRASE_!!!/.exec(
      text,
    )?.[1];
  if (!json) throw new Error("Missing canvas data");
  const data = JSON.parse(json) as CanvasData;
  data.raw.records = data.raw.records
    .filter(
      ({ typeName }) =>
        !["pointer", "instance", "instance_page_state"].includes(typeName),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  return { markdown: text.replace(json, ""), data };
};

export const readCanvasShapes = (obsidian: ObsidianApp): CanvasShape[] =>
  readCanvasDocument(obsidian).data.raw.records.filter(
    ({ typeName }) => typeName === "shape",
  );

export const expectCardLink = (app: ObsidianApp, card: CanvasShape): void => {
  const block = readCanvasDocument(app)
    .markdown.split(`[[${card.props.title}]]\n^`)[1]
    ?.split("\n")[0];
  expect(
    block ?? "",
    "Missing Markdown block reference for " + card.props.title,
  ).toMatch(/^[a-f0-9-]+$/);
  expect(card.props.src).toBe(`asset:obsidian.blockref.${block}`);
};

/** Different plugin versions measure the same card at different sizes. */
export const readCanvasContent = (obsidian: ObsidianApp): CanvasShape[] =>
  readCanvasShapes(obsidian).map(({ props, ...shape }) => ({
    ...shape,
    props: { ...props, w: undefined, h: undefined },
  }));

export const quitObsidian = async (app: ObsidianApp): Promise<void> => {
  await app.page
    .locator(".titlebar-button.mod-close")
    .click({ noWaitAfter: true })
    .catch(onClose);
  expect(await app.exited).toBe(0);
};

const onClose = (error: unknown): void => {
  if (!/closed/i.test(String(error))) throw error;
};

export const quitObsidianAtOnce = async ({
  page,
  exited,
}: ObsidianApp): Promise<void> => {
  await page
    .evaluate(() => {
      type Remote = { app: { quit: () => void } };
      const { require } = window as unknown as {
        require: (name: "@electron/remote") => Remote;
      };
      queueMicrotask(() => require("@electron/remote").app.quit());
    })
    .catch(onClose);
  expect(await exited).toBe(0);
};

type FileState = { text: string; modified: number };

/**
 * Every file of the vault that is the user's or the plugin's. Obsidian keeps its
 * own window layout, and Datacore its index, next to them.
 */
export const readVault = ({
  vaultPath,
}: ObsidianApp): Map<string, FileState> => {
  const files = new Map<string, FileState>();
  for (const entry of fs.readdirSync(vaultPath, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const filePath = path.join(entry.parentPath, entry.name);
    const name = path.relative(vaultPath, filePath).split(path.sep).join("/");
    if (name.startsWith(".obsidian/") && name !== PLUGIN_DATA_PATH) continue;
    files.set(name, {
      text: fs.readFileSync(filePath, "utf8"),
      modified: fs.statSync(filePath).mtimeMs,
    });
  }
  return files;
};
