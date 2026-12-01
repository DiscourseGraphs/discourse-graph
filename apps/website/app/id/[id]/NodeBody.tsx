import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

const markdownTypes = [
  "text/markdown",
  "text/obsidian+markdown",
  "text/roam+markdown",
];

const emptyBody = <p className="text-stone-600">No note content to display.</p>;

const visibleText = (html: string): string =>
  html.replace(/<[^>]+>/g, "").trim();

const addOutlineTargets = (
  html: string,
): { html: string; headings: { id: string; label: string }[] } => {
  const headings: { id: string; label: string }[] = [];
  // Match micromark's generated headings. Raw HTML is escaped before this step.
  const linkedHtml = html.replace(
    /<h([1-6])>([\s\S]*?)<\/h\1>/g,
    (heading: string, level: string, inner: string) => {
      const label = visibleText(inner);
      if (!label) return heading;
      const id = `note-section-${headings.length + 1}`;
      headings.push({ id, label });
      return `<h${level} id="${id}" tabindex="-1">${inner}</h${level}>`;
    },
  );
  return { html: headings.length >= 3 ? linkedHtml : html, headings };
};

export const NodeBody = ({
  contents,
}: {
  contents: { content_type: string; text: string | null }[];
}): React.ReactElement => {
  const markdown = contents.find(
    (row) => row.text !== null && markdownTypes.includes(row.content_type),
  );
  if (!markdown || markdown.text === null) {
    const text = contents.find(
      (row) => row.content_type === "text/plain",
    )?.text;
    return text?.trim() ? (
      <p className="whitespace-pre-wrap font-serif text-lg leading-relaxed [overflow-wrap:anywhere]">
        {text}
      </p>
    ) : (
      emptyBody
    );
  }
  const source =
    markdown.content_type === "text/obsidian+markdown"
      ? markdown.text
          .replace(/\r\n?/g, "\n")
          .replace(/^---[ \t]*\n(?:[^\n]*\n)*?---[ \t]*(?:\n|$)/, "")
      : markdown.text;
  // Insert only micromark output with raw HTML and dangerous protocols disabled.
  const html = micromark(source, {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });
  // Micromark escapes attribute values. Keep the encoded alt text when
  // replacing its generated image tags so the label stays plain text.
  const bodyHtml = html.replace(
    /<img src="[^"]*" alt="([^"]*)"(?: title="[^"]*")? \/>/g,
    "$1",
  );
  if (!visibleText(bodyHtml) && !/<(?:hr|input)\b/.test(bodyHtml))
    return emptyBody;
  const { html: linkedHtml, headings } = addOutlineTargets(bodyHtml);
  const articleHtml = linkedHtml
    .replaceAll(
      "<table>",
      '<div class="overflow-x-auto" role="region" aria-label="Scrollable table" tabindex="0"><table>',
    )
    .replaceAll("</table>", "</table></div>");
  return (
    <>
      {headings.length >= 3 && (
        <details className="mb-7 border-b border-stone-300 pb-3 text-sm">
          <summary className="cursor-pointer py-1.5 font-semibold">
            On this note
          </summary>
          <nav aria-label="Note sections">
            <ul className="space-y-1 pt-1">
              {headings.map(({ id, label }) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="inline-block py-1 text-secondary underline underline-offset-2 [overflow-wrap:anywhere]"
                    dangerouslySetInnerHTML={{ __html: label }}
                  />
                </li>
              ))}
            </ul>
          </nav>
        </details>
      )}
      <article
        className="prose prose-lg prose-stone prose-headings:font-sans prose-h1:text-2xl prose-h2:text-xl prose-a:text-secondary prose-a:underline-offset-2 prose-pre:overflow-x-auto prose-table:[overflow-wrap:normal] max-w-none font-serif leading-relaxed [overflow-wrap:anywhere]"
        dangerouslySetInnerHTML={{ __html: articleHtml }}
      />
    </>
  );
};
