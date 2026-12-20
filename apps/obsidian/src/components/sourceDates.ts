import type { FileStats } from "obsidian";

type SourceDate = {
  label: string;
  title: string;
};

type SourceDates = {
  createdAt: SourceDate;
  modifiedAt: SourceDate;
};

// When omitted, the runtime's locale and time zone apply, so the label shows
// the reader's local calendar day.
type DateDisplayOptions = {
  locale?: string;
  timeZone?: string;
};

const isValidEpochMs = (value: unknown): value is number =>
  typeof value === "number" && !Number.isNaN(new Date(value).getTime());

const formatSourceDate = ({
  epochMs,
  locale,
  timeZone,
}: DateDisplayOptions & { epochMs: number }): SourceDate => {
  const date = new Date(epochMs);
  return {
    label: date.toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone,
    }),
    title: date.toLocaleString(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }),
  };
};

export const getSourceDates = ({
  isImported,
  lastModified,
  stat,
  locale,
  timeZone,
}: DateDisplayOptions & {
  isImported: boolean;
  lastModified: unknown;
  stat: Pick<FileStats, "ctime" | "mtime"> | undefined;
}): SourceDates | null => {
  if (!isImported || !stat) return null;

  const modifiedAt = isValidEpochMs(lastModified) ? lastModified : stat.mtime;

  return {
    createdAt: formatSourceDate({ epochMs: stat.ctime, locale, timeZone }),
    modifiedAt: formatSourceDate({ epochMs: modifiedAt, locale, timeZone }),
  };
};
