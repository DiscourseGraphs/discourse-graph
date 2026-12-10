import React, { useState } from "react";
import { DiscourseContextPopover } from "~/components/DiscourseContextOverlay";
import type { DiscourseContextResults } from "~/components/DiscourseContext";

const EXAMPLE_NODE_UID = "dg-overlay-example";
const EXAMPLE_NODE_TITLE = "[[CLM]] - Sleep improves memory consolidation";
const EXAMPLE_REFS = 5;

const node = (uid: string, text: string, target: string) => ({
  [uid]: { uid, text, target },
});

const EXAMPLE_RESULTS: DiscourseContextResults = [
  {
    label: "Supported By",
    results: {
      ...node(
        "dg-overlay-example-evd-1",
        "[[EVD]] - Sleep-deprived mice forget maze routes",
        "Evidence",
      ),
      ...node(
        "dg-overlay-example-evd-2",
        "[[EVD]] - REM sleep improves recall in a human study",
        "Evidence",
      ),
    },
  },
  {
    label: "Informs",
    results: node(
      "dg-overlay-example-que-1",
      "[[QUE]] - How does sleep shape long-term memory?",
      "Question",
    ),
  },
];

const EXAMPLE_SCORE = EXAMPLE_RESULTS.reduce(
  (count, r) => count + Object.keys(r.results).length,
  0,
);

const DiscourseContextOverlayExample = (): React.ReactElement => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div
      className="flex flex-col gap-1 rounded border border-solid border-gray-300 p-3"
      // Settings closes on any Escape that reaches it, so close the open popover instead.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !isOpen) return;
        e.stopPropagation();
        setIsOpen(false);
      }}
    >
      <div className="flex items-center gap-1">
        <span>
          <span className="rm-page-ref__brackets">[[</span>
          <span className="rm-page-ref rm-page-ref--link">
            {EXAMPLE_NODE_TITLE}
          </span>
          <span className="rm-page-ref__brackets">]]</span>
        </span>
        <DiscourseContextPopover
          id="dg-overlay-example-badge"
          uid={EXAMPLE_NODE_UID}
          loading={false}
          score={EXAMPLE_SCORE}
          refs={EXAMPLE_REFS}
          results={EXAMPLE_RESULTS}
          preview
          isOpen={isOpen}
          onInteraction={setIsOpen}
        />
      </div>
      <div className="text-sm text-gray-500">
        Click the badge to see this node&apos;s discourse context.
      </div>
    </div>
  );
};

export default DiscourseContextOverlayExample;
