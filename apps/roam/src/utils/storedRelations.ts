// We made the decision to use "Store relations" terminology for the UI
// But there is still some legacy code that uses "Reified relations" terminology.
// ENG-1521: Update internal terminology to use "stored" instead of "reified"

import { getPersonalSetting } from "~/components/settings/utils/accessors";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";

export const getStoredRelationsEnabled = (): boolean =>
  getPersonalSetting<boolean>([PERSONAL_KEYS.reifiedRelationTriples]) === true;
