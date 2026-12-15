import { createPage } from "roamjs-components/writes";
import INITIAL_NODE_VALUES from "~/data/defaultDiscourseNodes";
import { getNodeTypePages } from "~/components/settings/utils/accessors";
import { DiscourseNodeSchema } from "~/components/settings/utils/zodSchema";
import { setBlockPropsAsync } from "./setBlockProps";
import { invalidateDiscourseNodeTypeCaches } from "./discourseNodeTypeCache";
import internalError from "./internalError";

const initializeDiscourseNodes = async (): Promise<boolean> => {
  const nodeTypePages = await getNodeTypePages().catch((error: unknown) => {
    internalError({
      error,
      type: "DG Default Node Types",
      sendEmail: false,
    });
    return undefined;
  });
  if (nodeTypePages?.length === 0) {
    await Promise.all(
      INITIAL_NODE_VALUES.map((n) =>
        createPage({
          title: `discourse-graph/nodes/${n.text}`,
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
        }).then((uid) => setBlockPropsAsync(uid, DiscourseNodeSchema.parse(n))),
      ),
    );
    invalidateDiscourseNodeTypeCaches();
    return true;
  }
  return false;
};

export default initializeDiscourseNodes;
