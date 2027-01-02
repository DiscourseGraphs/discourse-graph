import { expect, it } from "vitest";
import { getUpdatedMdContent } from "~/components/canvas/utils/tldraw";
import { TLDATA_DELIMITER_END, TLDATA_DELIMITER_START } from "~/constants";

it.each(["budget $100", "$$x^2$$", "a $& b", "costs 5$' b", "$20"])(
  "saves a canvas that holds %s",
  (text) => {
    const data = JSON.stringify({ text });
    const file = `${TLDATA_DELIMITER_START}\n{"text":"old"}\n${TLDATA_DELIMITER_END}`;
    const saved = getUpdatedMdContent(file, data)
      .replace(TLDATA_DELIMITER_START, "")
      .replace(TLDATA_DELIMITER_END, "");
    expect(saved.trim()).toBe(data);
  },
);
