import {
  Button,
  Icon,
  Popover,
  Position,
  Collapse,
  Card,
} from "@blueprintjs/core";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import renderWithUnmount from "roamjs-components/util/renderWithUnmount";
import { ContextContent } from "./DiscourseContext";
import useInViewport from "react-in-viewport/dist/es/lib/useInViewport";
import normalizePageTitle from "roamjs-components/queries/normalizePageTitle";
import deriveDiscourseNodeAttribute from "~/utils/deriveDiscourseNodeAttribute";
import { getDiscourseNodeSetting } from "~/components/settings/utils/accessors";
import { DISCOURSE_NODE_KEYS } from "~/components/settings/utils/settingKeys";
import { getStoredRelationsEnabled } from "~/utils/storedRelations";
import { useDiscourseContextMutationRefresh } from "~/utils/discourseContextMutationRefresh";
import nanoid from "nanoid";
import getPageUidByPageTitle from "roamjs-components/queries/getPageUidByPageTitle";
import getDiscourseContextResults from "~/utils/getDiscourseContextResults";
import findDiscourseNode from "~/utils/findDiscourseNode";
import getDiscourseNodes from "~/utils/getDiscourseNodes";
import getDiscourseRelations from "~/utils/getDiscourseRelations";
import { OnloadArgs } from "roamjs-components/types/native";
import getPageTitleByPageUid from "roamjs-components/queries/getPageTitleByPageUid";
import internalError from "~/utils/internalError";

type DiscourseData = {
  results: Awaited<ReturnType<typeof getDiscourseContextResults>>;
  refs: number;
};

const getOverlayInfo = async (
  tag: string,
  ignoreCache?: boolean,
): Promise<DiscourseData> => {
  try {
    const relations = getDiscourseRelations();
    const nodes = getDiscourseNodes();

    const [results, refs] = await Promise.all([
      getDiscourseContextResults({
        uid: getPageUidByPageTitle(tag),
        nodes,
        relations,
        ignoreCache,
      }),
      window.roamAlphaAPI.data.backend.q(
        `[:find ?a :where [?b :node/title "${normalizePageTitle(tag)}"] [?a :block/refs ?b]]`,
      ),
    ]);

    return {
      results,
      refs: refs.length,
    };
  } catch (error) {
    console.error(`Error getting overlay info for ${tag}:`, error);
    return {
      results: [],
      refs: 0,
    };
  }
};

const OPACITY_VALUES = [
  "5",
  "10",
  "15",
  "20",
  "25",
  "30",
  "35",
  "40",
  "45",
  "50",
  "55",
  "60",
  "65",
  "70",
  "75",
  "80",
  "85",
  "90",
  "95",
  "100",
] as const;

type OpacityValue = (typeof OPACITY_VALUES)[number];

type DiscourseContextOverlayBaseProps = {
  id: string;
  iconColor?: string;
  textColor?: string;
  opacity?: OpacityValue;
};

// need tag or uid
type DiscourseContextOverlayProps = DiscourseContextOverlayBaseProps &
  ({ tag: string; uid?: never } | { tag?: never; uid: string });

export const ICON_SIZE = 10;

export const DiscourseContextButton = ({
  id,
  iconColor,
  textColor,
  loading,
  score,
  refs,
  onClick,
  opacity = "100",
}: DiscourseContextOverlayBaseProps & {
  loading: boolean;
  score: string | number;
  refs: number;
  onClick?: (event: React.MouseEvent) => void;
}) => {
  return (
    <Button
      small
      id={id}
      className={`roamjs-discourse-context-overlay ${
        loading ? "animate-pulse" : ""
      }`}
      style={{
        minHeight: "initial",
        paddingTop: ".25rem",
        paddingBottom: ".25rem",
      }}
      minimal
      disabled={loading}
      onClick={onClick}
    >
      <div className="flex items-center gap-1.5">
        <Icon
          icon={"diagram-tree"}
          color={iconColor}
          style={{ opacity: `${Number(opacity) / 100}` }}
          size={ICON_SIZE}
        />
        <span
          className={`mr-1 text-xs leading-none opacity-${opacity}`}
          style={{ color: textColor }}
        >
          {loading ? "-" : score}
        </span>
        <Icon
          icon={"link"}
          color={iconColor}
          style={{ opacity: `${Number(opacity) / 100}` }}
          size={ICON_SIZE}
        />
        <span
          className={`text-xs leading-none opacity-${opacity}`}
          style={{ color: textColor }}
        >
          {loading ? "-" : refs}
        </span>
      </div>
    </Button>
  );
};

const useDiscourseContext = (uid: string, tag: string) => {
  const [loading, setLoading] = useState(true);
  const [results, setResults] = useState<DiscourseData["results"]>([]);
  const [refs, setRefs] = useState(0);
  const [score, setScore] = useState<number | string>(0);

  const getInfo = useCallback(
    (ignoreCache?: boolean) =>
      getOverlayInfo(tag, ignoreCache)
        .then(({ refs, results }) => {
          const discourseNode = findDiscourseNode({ uid: uid });
          if (discourseNode) {
            const numResults = results
              .map(
                (entry) =>
                  Object.keys(
                    (
                      entry as unknown as {
                        label: string;
                        results: Record<string, unknown>;
                      }
                    ).results,
                  ).length,
              )
              .reduce((acc, cur) => acc + cur, 0);
            const attribute =
              getDiscourseNodeSetting<string>(discourseNode.type, [
                DISCOURSE_NODE_KEYS.overlay,
              ]) || "Overlay";
            return deriveDiscourseNodeAttribute({
              uid: uid,
              attribute,
            }).then((score) => {
              setResults(results);
              setRefs(refs);
              setScore(score);

              const scoreFormula =
                getDiscourseNodeSetting<string>(discourseNode.type, [
                  DISCOURSE_NODE_KEYS.attributes,
                  attribute,
                ]) ?? "";
              if (scoreFormula === "" && score !== numResults) {
                internalError({
                  error: "DiscourseContext: Score does not match Num relations",
                  context: {
                    uid,
                    score,
                    numResults,
                    ignoreCache,
                    reified: getStoredRelationsEnabled(),
                  },
                });
              }
            });
          }
        })
        .finally(() => setLoading(false)),
    [tag, uid],
  );

  const refresh = useCallback(() => {
    setLoading(true);
    void getInfo(true);
  }, [getInfo]);

  useEffect(() => {
    void getInfo();
  }, [getInfo]);

  // The popover unmounts `ContextContent` while closed, so the overlay button's
  // score/refs would otherwise stay stale after a relation mutation.
  useDiscourseContextMutationRefresh({ uid, onMutationRefresh: refresh });

  return { loading, results, refs, score, refresh };
};

export const DiscourseContextPopover = ({
  id,
  iconColor,
  textColor,
  opacity = "100",
  uid,
  loading,
  score,
  refs,
  results,
  refresh,
  preview,
  isOpen,
  onInteraction,
}: DiscourseContextOverlayBaseProps & {
  uid: string;
  loading: boolean;
  score: string | number;
  refs: number;
  results: DiscourseData["results"];
  refresh?: (ignoreCache?: boolean) => void;
  preview?: boolean;
  isOpen?: boolean;
  onInteraction?: (nextOpenState: boolean) => void;
}) => (
  <Popover
    autoFocus={false}
    isOpen={isOpen}
    onInteraction={onInteraction}
    content={
      <div className="roamjs-discourse-context-popover relative max-w-3xl p-4">
        <ContextContent
          uid={uid}
          results={results}
          overlayRefresh={refresh}
          preview={preview}
        />
      </div>
    }
    target={
      <DiscourseContextButton
        id={id}
        iconColor={iconColor}
        textColor={textColor}
        loading={loading}
        score={score}
        refs={refs}
        opacity={opacity}
      ></DiscourseContextButton>
    }
    position={Position.BOTTOM}
  />
);

const DiscourseContextPopupOverlay = ({
  tag,
  id,
  uid,
  iconColor,
  textColor,
  opacity = "100",
}: DiscourseContextOverlayProps) => {
  const tagUid = useMemo(() => uid ?? getPageUidByPageTitle(tag), [uid, tag]);
  const uidTag = tag ?? (uid ? (getPageTitleByPageUid(uid) ?? "") : "");
  const { loading, results, refs, score, refresh } = useDiscourseContext(
    tagUid,
    uidTag,
  );
  return (
    <DiscourseContextPopover
      id={id}
      iconColor={iconColor}
      textColor={textColor}
      opacity={opacity}
      uid={tagUid}
      loading={loading}
      score={score}
      refs={refs}
      results={results}
      refresh={refresh}
    />
  );
};

export const DiscourseContextCollapseOverlay = ({
  tag,
  id,
  uid,
  iconColor,
  textColor,
  opacity = "100",
}: DiscourseContextOverlayProps) => {
  const [open, setOpen] = useState(false);
  const tagUid = useMemo(() => uid ?? getPageUidByPageTitle(tag), [uid, tag]);
  const uidTag = tag ?? (uid ? (getPageTitleByPageUid(uid) ?? "") : "");
  const { loading, results, refs, score, refresh } = useDiscourseContext(
    tagUid,
    uidTag,
  );
  return (
    <>
      <DiscourseContextButton
        id={id}
        iconColor={iconColor}
        textColor={textColor}
        loading={loading}
        score={score}
        refs={refs}
        opacity={opacity}
        onClick={() => {
          setOpen(!open);
        }}
      />
      <Collapse isOpen={open} keepChildrenMounted={true}>
        <Card className={"my-3" + (loading ? " bp3-skeleton" : "")}>
          <ContextContent
            uid={tagUid}
            results={results}
            overlayRefresh={refresh}
          />
        </Card>
      </Collapse>
    </>
  );
};

const Wrapper = ({ parent, tag }: { parent: HTMLElement; tag: string }) => {
  const id = useMemo(() => nanoid(), []);
  const { inViewport } = useInViewport(
    { current: parent },
    {},
    { disconnectOnLeave: false },
    {},
  );
  return inViewport ? (
    <DiscourseContextPopupOverlay tag={tag} id={id} />
  ) : (
    <Button
      small
      id={id}
      className={`roamjs-discourse-context-overlay`}
      style={{
        minHeight: "initial",
        paddingTop: ".25rem",
        paddingBottom: ".25rem",
      }}
      minimal
      disabled={true}
    >
      <div className="flex items-center gap-1.5">
        <Icon icon={"diagram-tree"} size={ICON_SIZE} />
        <span className={`mr-1 text-xs leading-none`}>-</span>
        <Icon icon={"link"} size={ICON_SIZE} />
        <span className={`text-xs leading-none`}>-</span>
      </div>
    </Button>
  );
};

export const render = ({
  tag,
  parent,
  onloadArgs,
}: {
  tag: string;
  parent: HTMLElement;
  onloadArgs: OnloadArgs;
}): void => {
  parent.style.margin = "0 8px";
  parent.onmousedown = (e) => e.stopPropagation();
  renderWithUnmount(<Wrapper tag={tag} parent={parent} />, parent, onloadArgs);
};

export default DiscourseContextPopupOverlay;
