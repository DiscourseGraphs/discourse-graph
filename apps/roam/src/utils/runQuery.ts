import type { OnloadArgs } from "roamjs-components/types/native";
import fireQuery, { QueryArgs } from "./fireQuery";
import parseQuery from "./parseQuery";
import parseResultSettings from "./parseResultSettings";
import postProcessResults from "./postProcessResults";
import { Column } from "./types";

const runQuery = ({
  parentUid,
  extensionAPI,
  inputs,
  local,
}: {
  parentUid: string;
  extensionAPI: OnloadArgs["extensionAPI"];
  inputs?: QueryArgs["inputs"];
  // The backend lags local writes by ~0.5s; pass true to query blocks just created.
  local?: boolean;
}) => {
  const queryArgs = Object.assign(parseQuery(parentUid), { inputs, local });
  return fireQuery(queryArgs).then((results) => {
    const settings = parseResultSettings(
      parentUid,
      [
        {
          key: "text",
          uid: window.roamAlphaAPI.util.generateUID(),
          selection: "node",
        } as Column,
      ].concat(
        queryArgs.selections.map((s) => ({
          key: s.label,
          uid: s.uid,
          selection: s.text,
        })),
      ),
      extensionAPI,
    );
    return postProcessResults(results, settings);
  });
};

export default runQuery;
