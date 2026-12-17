import getBasicTreeByParentUid from "roamjs-components/queries/getBasicTreeByParentUid";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import getDiscourseRelationLabels from "./getDiscourseRelationLabels";
import discourseConfigRef from "./discourseConfigRef";
import registerDiscourseDatalogTranslators from "./registerDiscourseDatalogTranslators";
import { unregisterDatalogTranslator } from "./conditionToDatalog";
import { DISCOURSE_CONFIG_PAGE_TITLE } from "~/data/constants";
import type { SettingsSnapshot } from "~/components/settings/utils/accessors";

const refreshConfigTree = (snapshot?: SettingsSnapshot) => {
  getDiscourseRelationLabels(undefined, snapshot).forEach((key) =>
    unregisterDatalogTranslator({ key }),
  );
  discourseConfigRef.tree = getBasicTreeByParentUid(
    getPageUidByPageTitle(DISCOURSE_CONFIG_PAGE_TITLE),
  );
  registerDiscourseDatalogTranslators(snapshot);
};

export default refreshConfigTree;
