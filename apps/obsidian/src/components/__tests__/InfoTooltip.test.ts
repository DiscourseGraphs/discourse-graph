import { describe, expect, it } from "vitest";
import {
  getDismissalDocument,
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

describe("getDismissalDocument", () => {
  it("listens on the pop-out window that holds the control", () => {
    const popoutDocument = { id: "popout" } as unknown as Document;

    expect(getDismissalDocument({ ownerDocument: popoutDocument })).toBe(
      popoutDocument,
    );
  });
});
