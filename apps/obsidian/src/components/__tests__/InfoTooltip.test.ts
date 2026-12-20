import { describe, expect, it, vi } from "vitest";
import {
  getDismissalDocument,
  isFocusLeavingInfoDetails,
  isPressOutsideInfoDetails,
} from "~/components/InfoTooltip";

const trigger = { id: "trigger" } as unknown as Node;
const details = { id: "details" } as unknown as Node;
const elsewhere = { id: "elsewhere" } as unknown as Node;

const container: Pick<Node, "contains"> = {
  contains: (node) => node === trigger || node === details,
};

describe("isPressOutsideInfoDetails", () => {
  it("closes on a press outside the trigger and its details", () => {
    expect(isPressOutsideInfoDetails({ target: elsewhere, container })).toBe(
      true,
    );
  });

  it("leaves a press on the trigger to its click toggle", () => {
    expect(isPressOutsideInfoDetails({ target: trigger, container })).toBe(
      false,
    );
  });

  it("stays open on a press inside the details", () => {
    expect(isPressOutsideInfoDetails({ target: details, container })).toBe(
      false,
    );
  });

  it("closes on a press once the container has unmounted", () => {
    expect(
      isPressOutsideInfoDetails({ target: trigger, container: null }),
    ).toBe(true);
  });
});

describe("isFocusLeavingInfoDetails", () => {
  it("closes when Tab moves focus outside the control", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: elsewhere, container })).toBe(
      true,
    );
  });

  it("stays open when focus moves between the trigger and its details", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: details, container })).toBe(
      false,
    );
  });

  it("stays open when the window loses focus", () => {
    expect(isFocusLeavingInfoDetails({ nextFocus: null, container })).toBe(
      false,
    );
  });
});

describe("getDismissalDocument", () => {
  it("listens on the pop-out window that holds the control", () => {
    const popoutDocument = { id: "popout" } as unknown as Document;

    expect(getDismissalDocument({ ownerDocument: popoutDocument })).toBe(
      popoutDocument,
    );
  });

  it("falls back to the main document once the container has unmounted", () => {
    const mainDocument = { id: "main" } as unknown as Document;
    vi.stubGlobal("document", mainDocument);
    try {
      expect(getDismissalDocument(null)).toBe(mainDocument);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
