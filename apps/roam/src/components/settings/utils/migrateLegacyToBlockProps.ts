import getBlockProps from "~/utils/getBlockProps";
import type { json } from "~/utils/getBlockProps";
import { setBlockPropsAsync } from "~/utils/setBlockProps";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import getBasicTreeByParentUid from "roamjs-components/queries/getBasicTreeByParentUid";
import discourseConfigRef from "~/utils/discourseConfigRef";
import { DISCOURSE_CONFIG_PAGE_TITLE } from "~/data/constants";
import { createBlock } from "roamjs-components/writes";
import { getSetting, setSetting } from "~/utils/extensionSettings";
import internalError from "~/utils/internalError";
import {
  LEGACY_SOURCED_FEATURE_FLAG_KEYS,
  readAllLegacyFeatureFlags,
  readAllLegacyGlobalSettings,
  readAllLegacyPersonalSettings,
  readAllLegacyDiscourseNodeSettings,
  getValidPersonalProps,
} from "./accessors";
import {
  FeatureFlagsSchema,
  GlobalSettingsSchema,
  PersonalSettingsSchema,
  DiscourseNodeSchema,
  DG_BLOCK_PROP_SETTINGS_PAGE_TITLE,
  DISCOURSE_NODE_PAGE_PREFIX,
  STATIC_TOP_LEVEL_ENTRIES,
  getPersonalSettingsKey,
} from "./zodSchema";
import type { z } from "zod";
import { invalidateDiscourseNodeTypeCaches } from "~/utils/discourseNodeTypeCache";
import {
  GRAPH_MIGRATION_MARKER,
  PERSONAL_MIGRATION_MARKER,
} from "./migrationMarkers";

const LOG_PREFIX = "[DG BlockProps Migration]";
const MAX_ERROR_CONTEXT_LENGTH = 5000;

const hasGraphMigrationMarker = (blockMap: Record<string, string>): boolean =>
  !!blockMap[GRAPH_MIGRATION_MARKER];

const loadLegacyConfigTree = (): void => {
  if (discourseConfigRef.tree.some((n) => n.text === "grammar")) return;
  discourseConfigRef.tree = getBasicTreeByParentUid(
    getPageUidByPageTitle(DISCOURSE_CONFIG_PAGE_TITLE),
  );
};

const isPropsValid = (
  schema: z.ZodTypeAny,
  props: Record<string, json> | null,
): boolean =>
  !!props && Object.keys(props).length > 0 && schema.safeParse(props).success;

const serializeErrorContext = (value: unknown): string => {
  try {
    return JSON.stringify(value).slice(0, MAX_ERROR_CONTEXT_LENGTH);
  } catch {
    return String(value);
  }
};

type ValuePath = (string | number)[];

const readValueAt = (root: unknown, path: ValuePath): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      typeof value === "object" && value !== null
        ? (value as Record<string | number, unknown>)[key]
        : undefined,
    root,
  );

const withoutValueAt = (root: unknown, path: ValuePath): unknown => {
  const copy: unknown = structuredClone(root);
  const parent = readValueAt(copy, path.slice(0, -1));
  const key = path[path.length - 1];
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else if (typeof parent === "object" && parent !== null) {
    Reflect.deleteProperty(parent, key);
  }
  return copy;
};

const hasKeyAt = (root: unknown, path: ValuePath): boolean => {
  const parent = readValueAt(root, path.slice(0, -1));
  return (
    typeof parent === "object" &&
    parent !== null &&
    path[path.length - 1] in parent
  );
};

const isSamePath = (a: ValuePath, b: ValuePath): boolean =>
  a.length === b.length && a.every((key, index) => key === b[index]);

const hasIssueAtPathOrParent = (
  result: ReturnType<z.ZodTypeAny["safeParse"]>,
  path: ValuePath,
): boolean =>
  !result.success &&
  result.error.issues.some(
    (issue) =>
      isSamePath(issue.path, path) || isSamePath(issue.path, path.slice(0, -1)),
  );

const dropInvalidValues = (
  schema: z.ZodTypeAny,
  data: unknown,
): {
  value: Record<string, json>;
  dropped: { path: ValuePath; reason: string }[];
} | null => {
  let current = data;
  const dropped: { path: ValuePath; reason: string }[] = [];
  for (;;) {
    const result = schema.safeParse(current);
    if (result.success) {
      return { value: result.data as Record<string, json>, dropped };
    }
    const issue = result.error.issues[result.error.issues.length - 1];
    let path = issue.path;
    while (path.length > 0 && !hasKeyAt(current, path)) {
      path = path.slice(0, -1);
    }
    let next = withoutValueAt(current, path);
    while (
      path.length > 0 &&
      hasIssueAtPathOrParent(schema.safeParse(next), path)
    ) {
      path = path.slice(0, -1);
      next = withoutValueAt(current, path);
    }
    if (path.length === 0) return null;
    dropped.unshift({ path, reason: issue.message });
    current = next;
  }
};

const shouldWrite = (
  schema: z.ZodTypeAny,
  currentProps: Record<string, json> | null,
  parsedLegacy: Record<string, json>,
): boolean => {
  if (!isPropsValid(schema, currentProps)) {
    return true;
  }

  return JSON.stringify(parsedLegacy) !== JSON.stringify(currentProps);
};

const migrateSection = async ({
  label,
  blockUid,
  schema,
  legacyData,
  onWrite,
}: {
  label: string;
  blockUid: string;
  schema: z.ZodTypeAny;
  legacyData: Record<string, unknown>;
  onWrite?: () => void;
}): Promise<boolean> => {
  const currentProps = getBlockProps(blockUid);

  const salvaged = dropInvalidValues(schema, legacyData);
  if (!salvaged) {
    const parseError = schema.safeParse(legacyData).error;
    console.warn(`${LOG_PREFIX} ${label}: Zod validation failed, skipping`, {
      error: parseError?.message,
    });
    internalError({
      error: parseError,
      type: "DG Block Props Migration",
      context: {
        label,
        blockUid,
        legacyData: serializeErrorContext(legacyData),
        currentProps: serializeErrorContext(currentProps),
      },
      sendEmail: false,
    });
    return false;
  }

  for (const { path, reason } of salvaged.dropped) {
    const pathText = path.join(" > ");
    internalError({
      error: `Dropped invalid legacy setting: ${label} > ${pathText}`,
      type: "DG Block Props Migration",
      context: { label, blockUid, path: pathText, reason },
      sendEmail: false,
    });
  }

  const parsedLegacy = salvaged.value;
  if (!shouldWrite(schema, currentProps, parsedLegacy)) {
    console.log(`${LOG_PREFIX} ${label}: props already non-default, skipping`);
    return true;
  }

  try {
    await setBlockPropsAsync(blockUid, parsedLegacy, false);
    onWrite?.();
    console.log(`${LOG_PREFIX} ${label}: migrated`);
    return true;
  } catch (error) {
    console.warn(`${LOG_PREFIX} ${label}: write failed, skipping`, error);
    internalError({
      error,
      type: "DG Block Props Migration",
      context: {
        label,
        blockUid,
        legacyData: serializeErrorContext(legacyData),
        currentProps: serializeErrorContext(currentProps),
      },
      sendEmail: false,
    });
    return false;
  }
};

const migrateDiscourseNodes = async (): Promise<boolean> => {
  const nodePages = (await window.roamAlphaAPI.data.async.fast.q(`
    [:find ?uid ?title
     :where
     [?page :node/title ?title]
     [?page :block/uid ?uid]
     [(clojure.string/starts-with? ?title "${DISCOURSE_NODE_PAGE_PREFIX}")]]
  `)) as [string, string][];

  let allOk = true;

  for (const [nodePageUid, title] of nodePages) {
    if (typeof nodePageUid !== "string" || typeof title !== "string") continue;

    const nodeText = title.replace(DISCOURSE_NODE_PAGE_PREFIX, "");
    const legacyData = readAllLegacyDiscourseNodeSettings(
      nodePageUid,
      nodeText,
    );
    if (!legacyData) {
      if (isPropsValid(DiscourseNodeSchema, getBlockProps(nodePageUid))) {
        console.log(
          `${LOG_PREFIX} Discourse Node (${nodeText}): legacy unreadable but props already valid, skipping`,
        );
        continue;
      }
      console.warn(
        `${LOG_PREFIX} Discourse Node (${nodeText}): legacy data unreadable`,
      );
      internalError({
        error: `Legacy discourse node data unreadable: ${nodeText}`,
        type: "DG Block Props Migration",
        context: {
          label: `Discourse Node (${nodeText})`,
          blockUid: nodePageUid,
          currentProps: serializeErrorContext(getBlockProps(nodePageUid)),
        },
        sendEmail: false,
      });
    }

    if (
      !(await migrateSection({
        label: `Discourse Node (${nodeText})`,
        blockUid: nodePageUid,
        schema: DiscourseNodeSchema,
        legacyData: legacyData ?? {
          ...getBlockProps(nodePageUid),
          text: nodeText,
          type: nodePageUid,
        },
        onWrite: invalidateDiscourseNodeTypeCaches,
      }))
    ) {
      allOk = false;
    }
  }

  return allOk;
};

export const migrateGraphLevel = async (
  blockUids: Record<string, string>,
): Promise<void> => {
  const pageUid = getPageUidByPageTitle(DG_BLOCK_PROP_SETTINGS_PAGE_TITLE);
  if (!pageUid) {
    internalError({
      error: `Settings page not found: ${DG_BLOCK_PROP_SETTINGS_PAGE_TITLE}`,
      type: "DG Block Props Migration",
      context: { scope: "graph" },
      sendEmail: false,
    });
    return;
  }

  if (hasGraphMigrationMarker(blockUids)) {
    return;
  }

  loadLegacyConfigTree();
  let failures = 0;

  const featureFlagUid = blockUids[STATIC_TOP_LEVEL_ENTRIES.featureFlags.key];
  if (!featureFlagUid) {
    internalError({
      error: `Missing block uid for ${STATIC_TOP_LEVEL_ENTRIES.featureFlags.key}`,
      type: "DG Block Props Migration",
      context: {
        scope: "graph",
        blockUids: serializeErrorContext(blockUids),
      },
      sendEmail: false,
    });
    failures++;
  } else {
    const legacyFlags = readAllLegacyFeatureFlags();
    const mergedFlags: Record<string, json> = {
      ...getBlockProps(featureFlagUid),
    };
    for (const key of LEGACY_SOURCED_FEATURE_FLAG_KEYS) {
      const value = legacyFlags[key];
      if (value !== undefined) {
        mergedFlags[key] = value;
      }
    }
    if (
      !(await migrateSection({
        label: "Feature Flags",
        blockUid: featureFlagUid,
        schema: FeatureFlagsSchema,
        legacyData: mergedFlags,
      }))
    ) {
      failures++;
    }
  }

  const globalUid = blockUids[STATIC_TOP_LEVEL_ENTRIES.global.key];
  if (!globalUid) {
    internalError({
      error: `Missing block uid for ${STATIC_TOP_LEVEL_ENTRIES.global.key}`,
      type: "DG Block Props Migration",
      context: {
        scope: "graph",
        blockUids: serializeErrorContext(blockUids),
      },
      sendEmail: false,
    });
    failures++;
  } else {
    const legacyGlobal = readAllLegacyGlobalSettings();
    if (
      !(await migrateSection({
        label: "Global",
        blockUid: globalUid,
        schema: GlobalSettingsSchema,
        legacyData: legacyGlobal,
      }))
    ) {
      failures++;
    }
  }

  if (!(await migrateDiscourseNodes())) {
    failures++;
  }

  if (failures === 0) {
    try {
      await createBlock({
        parentUid: pageUid,
        node: { text: GRAPH_MIGRATION_MARKER },
      });
      invalidateDiscourseNodeTypeCaches();
      console.log(`${LOG_PREFIX} graph-level: completed`);
    } catch (e) {
      console.warn(
        `${LOG_PREFIX} graph-level: data migrated but marker write failed (will retry next load)`,
        e,
      );
    }
  } else {
    console.warn(
      `${LOG_PREFIX} graph-level: ${failures} section(s) failed, marker not created (will retry next load)`,
    );
  }
};

export const migratePersonalSettings = async (
  blockUids: Record<string, string>,
): Promise<void> => {
  if (getSetting<boolean>(PERSONAL_MIGRATION_MARKER, false)) {
    return;
  }

  const personalKey = getPersonalSettingsKey();
  const personalUid = blockUids[personalKey];
  if (!personalUid) {
    console.warn(
      `${LOG_PREFIX} personal: block not found for key "${personalKey}", skipping`,
    );
    internalError({
      error: `Missing personal settings block for key "${personalKey}"`,
      type: "DG Block Props Migration",
      context: {
        scope: "personal",
        personalKey,
        blockUids: serializeErrorContext(blockUids),
      },
      sendEmail: false,
    });
    return;
  }

  loadLegacyConfigTree();
  // A re-added dev extension starts with empty settings; keep graph values for missing keys.
  const legacyPersonal = readAllLegacyPersonalSettings(
    getValidPersonalProps(getBlockProps(personalUid)),
  );
  const ok = await migrateSection({
    label: "Personal",
    blockUid: personalUid,
    schema: PersonalSettingsSchema,
    legacyData: legacyPersonal,
  });

  if (ok) {
    try {
      await setSetting(PERSONAL_MIGRATION_MARKER, true);
      console.log(`${LOG_PREFIX} personal: completed`);
    } catch (e) {
      console.warn(
        `${LOG_PREFIX} personal: data migrated but marker write failed (will retry next load)`,
        e,
      );
    }
  } else {
    console.warn(
      `${LOG_PREFIX} personal: failed, marker not created (will retry next load)`,
    );
  }
};
