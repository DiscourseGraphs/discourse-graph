import { describe, it, expect } from "vitest";
import { negotiate } from "../../app/utils/conversion/negotiate";

const OFFERS = [
  "application/ld+json",
  "application/json",
  "text/html",
] as const;

describe("negotiate", () => {
  it("sends browsers to HTML", () => {
    expect(
      negotiate(
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        OFFERS,
      ),
    ).toBe("text/html");
  });

  it.each([null, "", "*/*"])(
    "gives JSON-LD to clients that accept anything (%j)",
    (accept) => {
      expect(negotiate(accept, OFFERS)).toBe("application/ld+json");
    },
  );

  it("follows explicit preferences", () => {
    expect(negotiate("application/ld+json", OFFERS)).toBe(
      "application/ld+json",
    );
    expect(negotiate("application/json", OFFERS)).toBe("application/json");
    expect(negotiate("text/html;q=0.5, application/ld+json", OFFERS)).toBe(
      "application/ld+json",
    );
  });

  it("uses the most specific matching range", () => {
    expect(negotiate("*/*, text/html;q=0", OFFERS)).toBe("application/ld+json");
    expect(negotiate("application/*;q=0.2, text/*", OFFERS)).toBe("text/html");
  });

  it("accepts none for RDF-only readers", () => {
    expect(
      negotiate("text/turtle, application/rdf+xml;q=0.9", OFFERS),
    ).toBeUndefined();
  });
});
