// We made the decision to use "Store relations" terminology for the UI
// But there is still some legacy code that uses "Reified relations" terminology.
// ENG-1521: Update internal terminology to use "stored" instead of "reified"

import { DISCOURSE_CONFIG_PAGE_TITLE } from "~/data/constants";
import { getPersonalSetting } from "~/components/settings/utils/accessors";
import { PERSONAL_KEYS } from "~/components/settings/utils/settingKeys";

const INSTALL_CUTOFF = Date.parse("2026-03-01T00:00:00.000Z");

// Stored relations are the default for new DG installs. We use the config
// page create date as the install cutoff because it reflects when DG was first
// initialized in the graph.
export const getInstallDefault = (): boolean => {
  const page = window.roamAlphaAPI.pull("[:create/time]", [
    ":node/title",
    DISCOURSE_CONFIG_PAGE_TITLE,
  ]) as { ":create/time"?: number } | null;
  if (!page) return true; // handle case where config page doesn't exist yet, assume new install

  const createdAt = page[":create/time"];
  return typeof createdAt === "number" && createdAt >= INSTALL_CUTOFF;
};

export const getStoredRelationsEnabled = (): boolean =>
  getPersonalSetting<boolean>([PERSONAL_KEYS.reifiedRelationTriples]) === true;
