import {
  bulkReadSettings,
  getAllRelations,
  type SettingsSnapshot,
} from "~/components/settings/utils/accessors";

export type Triple = readonly [string, string, string];
export type DiscourseRelation = {
  triples: Triple[];
  id: string;
  label: string;
  source: string;
  destination: string;
  complement: string;
};

const getDiscourseRelations = (snapshot?: SettingsSnapshot) => {
  const settings = snapshot ?? bulkReadSettings();
  return getAllRelations(settings);
};

export default getDiscourseRelations;
