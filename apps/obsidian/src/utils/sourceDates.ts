import type { FileStats } from "obsidian";

type SourceDate = {
  dateTime: string;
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

const formatSourceDate = ({
  epochMs,
  locale,
  timeZone,
}: DateDisplayOptions & { epochMs: number }): SourceDate => {
  const date = new Date(epochMs);
  return {
    dateTime: date.toISOString(),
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

  const modifiedAt =
    typeof lastModified === "number" && Number.isFinite(lastModified)
      ? lastModified
      : stat.mtime;

  return {
    createdAt: formatSourceDate({ epochMs: stat.ctime, locale, timeZone }),
    modifiedAt: formatSourceDate({ epochMs: modifiedAt, locale, timeZone }),
  };
};
