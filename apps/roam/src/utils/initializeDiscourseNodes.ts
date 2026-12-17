import { createPage } from "roamjs-components/writes";
import INITIAL_NODE_VALUES from "~/data/defaultDiscourseNodes";
import { getNodeTypePages } from "~/components/settings/utils/accessors";
import { GRAPH_MIGRATION_MARKER } from "~/components/settings/utils/migrationMarkers";
import {
  DiscourseNodeSchema,
  DISCOURSE_NODE_PAGE_PREFIX,
} from "~/components/settings/utils/zodSchema";
import getBlockProps from "./getBlockProps";
import { setBlockPropsAsync } from "./setBlockProps";
import { invalidateDiscourseNodeTypeCaches } from "./discourseNodeTypeCache";
import internalError from "./internalError";

const ERROR_TYPE = "DG Default Node Types";

const reportFailure =
  (n: (typeof INITIAL_NODE_VALUES)[number]) =>
  (error: unknown): void =>
    internalError({
      error,
      type: ERROR_TYPE,
      context: { nodeType: n.text },
      sendEmail: false,
    });

const initializeDiscourseNodes = async (
  blockUids: Record<string, string>,
): Promise<boolean> => {
  const nodeTypePages = await getNodeTypePages().catch((error: unknown) => {
    internalError({
      error,
      type: ERROR_TYPE,
      sendEmail: false,
    });
    return undefined;
  });
  if (nodeTypePages?.length === 0) {
    await Promise.all(
      INITIAL_NODE_VALUES.map((n) =>
        createPage({
          title: `${DISCOURSE_NODE_PAGE_PREFIX}${n.text}`,
          uid: n.type,
          tree: [
            { text: "Format", children: [{ text: n.format || "" }] },
            { text: "Shortcut", children: [{ text: n.shortcut || "" }] },
            { text: "Tag", children: [{ text: n.tag || "" }] },
            { text: "Graph Overview" },
            {
              text: "Canvas",
              children: [
                {
                  text: "color",
                  children: [{ text: n.canvasSettings?.color || "" }],
                },
              ],
            },
          ],
        })
          .then((uid) => setBlockPropsAsync(uid, DiscourseNodeSchema.parse(n)))
          .catch(reportFailure(n)),
      ),
    );
    invalidateDiscourseNodeTypeCaches();
    return true;
  }
  if (!nodeTypePages || !blockUids[GRAPH_MIGRATION_MARKER]) return false;

  const defaultsWithoutProps = INITIAL_NODE_VALUES.flatMap((n) =>
    n.type &&
    nodeTypePages.some(
      ([uid, title]) =>
        uid === n.type && title === `${DISCOURSE_NODE_PAGE_PREFIX}${n.text}`,
    ) &&
    Object.keys(getBlockProps(n.type)).length === 0
      ? [{ uid: n.type, n }]
      : [],
  );
  if (defaultsWithoutProps.length === 0) return false;

  await Promise.all(
    defaultsWithoutProps.map(({ uid, n }) =>
      setBlockPropsAsync(uid, DiscourseNodeSchema.parse(n)).catch(
        reportFailure(n),
      ),
    ),
  );
  invalidateDiscourseNodeTypeCaches();
  return true;
};

export default initializeDiscourseNodes;
