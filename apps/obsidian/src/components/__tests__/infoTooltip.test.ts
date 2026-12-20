import { describe, expect, it } from "vitest";
import {
  getDismissalDocument,
  shouldCloseInfoDetails,
} from "~/components/InfoTooltip";

const trigger = { id: "trigger" } as unknown as Node;
const details = { id: "details" } as unknown as Node;
const elsewhere = { id: "elsewhere" } as unknown as Node;

const container: Pick<Node, "contains"> = {
  contains: (node) => node === trigger || node === details,
};

describe("shouldCloseInfoDetails", () => {
  it("closes on a press outside the trigger and its details", () => {
    expect(
      shouldCloseInfoDetails({
        event: { type: "pointerdown", target: elsewhere },
        container,
      }),
    ).toBe(true);
  });

  it("leaves a press on the trigger to its click toggle", () => {
    expect(
      shouldCloseInfoDetails({
        event: { type: "pointerdown", target: trigger },
        container,
      }),
    ).toBe(false);
  });

  it("stays open on a press inside the details", () => {
    expect(
      shouldCloseInfoDetails({
        event: { type: "pointerdown", target: details },
        container,
      }),
    ).toBe(false);
  });

  it("closes on a press once the container has unmounted", () => {
    expect(
      shouldCloseInfoDetails({
        event: { type: "pointerdown", target: trigger },
        container: null,
      }),
    ).toBe(true);
  });

  it("closes on Escape", () => {
    expect(
      shouldCloseInfoDetails({
        event: { type: "keydown", key: "Escape" },
        container,
      }),
    ).toBe(true);
  });

  it.each(["Enter", " ", "Tab", "a"])("does not close on %j", (key) => {
    expect(
      shouldCloseInfoDetails({ event: { type: "keydown", key }, container }),
    ).toBe(false);
  });
});

describe("getDismissalDocument", () => {
  it("listens on the pop-out window that holds the control", () => {
    const popoutDocument = { id: "popout" } as unknown as Document;

    expect(getDismissalDocument({ ownerDocument: popoutDocument })).toBe(
      popoutDocument,
    );
  });
});
