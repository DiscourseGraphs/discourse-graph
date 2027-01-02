/**
 * Runtime stand-in for the `obsidian` package, aliased in vitest.config.mts.
 * The real package ships types with no runtime entry point, so a value import
 * needs an implementation here before the module under test will load.
 *
 * obsidianStub.conformance.ts holds each member to its section below. See
 * "Keeping the stub honest" in AGENTS.md before adding one.
 */

import { parse as parseYamlUpstream } from "yaml";
import type {
  Debouncer,
  EventRef,
  FileStats,
  TFolder as ObsidianTFolder,
  Vault,
} from "obsidian";

/**
 * Fields Obsidian fills from a live vault or the DOM. `null` is falsy, so a
 * guarded path (`if (el)`, `el ?? fallback`) silently takes the absent branch
 * and passes for the wrong reason. Never assert on one; use a real double.
 */
const absent = <T>(): T => null as unknown as T;

// --- Conformant ------------------------------------------------------------

export class TAbstractFile {
  vault: Vault = absent<Vault>();
  path = "";
  name = "";
  parent: ObsidianTFolder | null = null;
}

export class TFile extends TAbstractFile {
  stat: FileStats = { ctime: 0, mtime: 0, size: 0 };
  basename = "";
  extension = "md";
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];
  /** Obsidian decides this by path, not by parent, so a default folder is not root. */
  isRoot(): boolean {
    return this.path === "/";
  }
}

export class Notice {
  noticeEl = absent<HTMLElement>();
  containerEl = absent<HTMLElement>();
  messageEl = absent<HTMLElement>();
  /** Not on the real class; the stub keeps these so a test can read what was shown. */
  shownMessage: string | DocumentFragment;
  shownDuration: number | undefined;

  constructor(message: string | DocumentFragment, duration?: number) {
    this.shownMessage = message;
    this.shownDuration = duration;
  }

  setMessage(message: string | DocumentFragment): this {
    this.shownMessage = message;
    return this;
  }

  hide(): void {}
}

export const Platform = {
  isDesktop: true,
  isMobile: false,
  isDesktopApp: true,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isPhone: false,
  isTablet: false,
  isMacOS: true,
  isWin: false,
  isLinux: false,
  isSafari: false,
  resourcePathPrefix: "app://obsidian-stub/",
};

/** Built from a string: Prettier rewrites these escapes in a regex literal into the invisible characters. */
const NBSP_RE = new RegExp("[\\u00A0\\u202F]", "g");

/**
 * Mirrors Obsidian's four steps in order. Stripping slashes empties a root
 * path, which is why "" becomes "/", and there is deliberately no trim.
 */
export const normalizePath = (path: string): string => {
  const stripped = path.replace(/([\\/])+/g, "/").replace(/(^\/+|\/+$)/g, "");
  return (stripped === "" ? "/" : stripped)
    .replace(NBSP_RE, " ")
    .normalize("NFC");
};

/**
 * Obsidian's `parseYaml` is `YAML.parse` from the `yaml` package, not js-yaml,
 * so the stub delegates to that package rather than reimplementing it.
 */
export const parseYaml = (yaml: string): unknown => parseYamlUpstream(yaml);

export const parseLinktext = (
  linktext: string,
): { path: string; subpath: string } => {
  const hashIndex = linktext.indexOf("#");
  if (hashIndex < 0) return { path: linktext, subpath: "" };
  return {
    path: linktext.slice(0, hashIndex),
    subpath: linktext.slice(hashIndex),
  };
};

export const setIcon = (): void => {};
export const setTooltip = (): void => {};

/**
 * Collapses the delay: the callback runs on every call. Nothing is ever
 * pending, so `run()` flushes nothing and `cancel()` cancels nothing. A test
 * that needs real timing should fake timers instead.
 */
export const debounce = <T extends unknown[], V>(
  cb: (...args: [...T]) => V,
): Debouncer<T, V> => {
  const debouncer = ((...args: [...T]) => {
    cb(...args);
    return debouncer;
  }) as Debouncer<T, V>;
  debouncer.cancel = () => debouncer;
  debouncer.run = () => undefined;
  return debouncer;
};

/**
 * Reimplements Obsidian's lifecycle, read from obsidian.asar (1.8.9 and
 * 1.16.1 match, except that 1.16.1 also collects promises from `onload`): `addChild`
 * loads the child when the parent is loaded, `removeChild` unloads it, and
 * `unload` unloads children before running registered cleanups, newest
 * first. Unloading a component that was never loaded does nothing, so its
 * registrations stay in place.
 */
type ChildComponent = { load: () => void; unload: () => void };

export class Component {
  private loaded = false;
  private cleanups: (() => unknown)[] = [];
  private children: ChildComponent[] = [];

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.onload();
    for (const child of this.children.slice()) child.load();
  }

  onload(): void {}

  unload(): void {
    if (!this.loaded) return;
    this.loaded = false;
    while (this.children.length > 0) this.children.pop()?.unload();
    while (this.cleanups.length > 0) this.cleanups.pop()?.();
    this.onunload();
  }

  onunload(): void {}

  addChild<T extends ChildComponent>(component: T): T {
    this.children.push(component);
    if (this.loaded) component.load();
    return component;
  }

  removeChild<T extends ChildComponent>(component: T): T {
    const index = this.children.indexOf(component);
    if (index !== -1) {
      this.children.splice(index, 1);
      component.unload();
    }
    return component;
  }

  register(cb: () => unknown): void {
    this.cleanups.push(cb);
  }

  registerEvent(eventRef: EventRef): void {
    this.register(() =>
      (
        eventRef as unknown as { e: { offref: (ref: EventRef) => void } }
      ).e.offref(eventRef),
    );
  }

  // eslint-disable-next-line max-params -- mirrors Obsidian's registerDomEvent signature
  registerDomEvent(
    el: Window | Document | HTMLElement,
    type: string,
    callback: (this: HTMLElement, ev: Event) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void {
    el.addEventListener(type, callback, options);
    this.register(() => el.removeEventListener(type, callback, options));
  }

  registerInterval(id: number): number {
    this.register(() => clearInterval(id));
    return id;
  }
}

// --- Shells ----------------------------------------------------------------

export class Events {}
export class Modal {}
export class Plugin {}
export class SuggestModal {}
export class PluginSettingTab {}
export class TextFileView {}
