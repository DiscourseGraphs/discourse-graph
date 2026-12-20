import { describe, expect, it } from "vitest";
import { getSourceDates } from "~/utils/sourceDates";

const CREATED = Date.UTC(2026, 6, 26, 15, 30);
const MODIFIED = Date.UTC(2026, 9, 11, 9, 5);
const FILE_MTIME = Date.UTC(2026, 11, 1, 18, 45);

const importedDates = (
  overrides: Partial<Parameters<typeof getSourceDates>[0]> = {},
): ReturnType<typeof getSourceDates> =>
  getSourceDates({
    isImported: true,
    lastModified: MODIFIED,
    stat: { ctime: CREATED, mtime: FILE_MTIME },
    locale: "en-US",
    timeZone: "UTC",
    ...overrides,
  });

describe("getSourceDates", () => {
  it("shows the date with a short month name and no time", () => {
    const dates = importedDates();

    expect(dates?.createdAt.label).toBe("Jul 26, 2026");
    expect(dates?.modifiedAt.label).toBe("Oct 11, 2026");
    expect(dates?.createdAt.label).not.toMatch(/\d:\d/);
  });

  it("orders the date parts for the reader's locale", () => {
    expect(importedDates({ locale: "en-GB" })?.modifiedAt.label).toBe(
      "11 Oct 2026",
    );
  });

  it("keeps the full timestamp for the hover title", () => {
    const dates = importedDates();

    expect(dates?.createdAt.title).toMatch(/^Jul 26, 2026, 3:30\sPM$/);
    expect(dates?.createdAt.dateTime).toBe("2026-07-26T15:30:00.000Z");
  });

  it("shows the calendar day in the reader's time zone", () => {
    const utcMidnight = Date.UTC(2026, 6, 26);
    const stat = { ctime: utcMidnight, mtime: utcMidnight };

    expect(importedDates({ stat, timeZone: "UTC" })?.createdAt.label).toBe(
      "Jul 26, 2026",
    );
    expect(
      importedDates({ stat, timeZone: "America/New_York" })?.createdAt.label,
    ).toBe("Jul 25, 2026");
    expect(
      importedDates({ stat, timeZone: "Asia/Tokyo" })?.createdAt.label,
    ).toBe("Jul 26, 2026");
  });

  it("changes day exactly at local midnight", () => {
    const newYorkMidnight = Date.UTC(2026, 6, 26, 4);
    const label = (epochMs: number): string | undefined =>
      importedDates({
        stat: { ctime: epochMs, mtime: epochMs },
        timeZone: "America/New_York",
      })?.createdAt.label;

    expect(label(newYorkMidnight - 1)).toBe("Jul 25, 2026");
    expect(label(newYorkMidnight)).toBe("Jul 26, 2026");
  });

  it("uses the source's last modified time over the file's mtime", () => {
    expect(importedDates()?.modifiedAt.dateTime).toBe(
      new Date(MODIFIED).toISOString(),
    );
  });

  it.each([undefined, "2026-10-11", Number.NaN])(
    "falls back to the file's mtime when lastModified is %s",
    (lastModified) => {
      expect(importedDates({ lastModified })?.modifiedAt.label).toBe(
        "Dec 1, 2026",
      );
    },
  );

  it("shows no source dates for a local node", () => {
    expect(importedDates({ isImported: false })).toBeNull();
  });

  it("shows no source dates when the file has no stats", () => {
    expect(importedDates({ stat: undefined })).toBeNull();
  });
});
