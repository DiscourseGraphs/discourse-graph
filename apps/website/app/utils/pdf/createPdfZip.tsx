import { AsyncLocalStorage } from "node:async_hooks";
import React from "react";
import {
  Document,
  Page,
  Text,
  StyleSheet,
  renderToBuffer,
  View,
  Link,
  Image,
} from "@react-pdf/renderer";
import JSZip from "jszip";
import { createImageLoader, type ImageLoader } from "./fetchPublicImage";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// react-pdf resolves the built-in Times variants from fontWeight and fontStyle.
const FONT_FAMILY = "Times-Roman";
const MARGIN_BOTTOM = 12;
const FONT_SIZE = 14;

const styles = StyleSheet.create({
  body: {
    fontFamily: FONT_FAMILY,
    padding: 35,
  },
  p: {
    marginBottom: MARGIN_BOTTOM,
    fontSize: FONT_SIZE,
  },
  listItem: {
    marginBottom: MARGIN_BOTTOM,
    fontSize: FONT_SIZE,
  },
  link: {
    color: "blue",
    textDecoration: "underline",
  },
  title: {
    fontSize: 32,
    fontFamily: FONT_FAMILY,
    lineHeight: 1.3,
  },
  h1: {
    fontSize: 28,
    fontWeight: "bold",
    fontFamily: FONT_FAMILY,
    marginBottom: MARGIN_BOTTOM,
  },
  h2: {
    fontSize: 25,
    fontWeight: "bold",
    fontFamily: FONT_FAMILY,
    marginBottom: MARGIN_BOTTOM,
  },
  h3: {
    color: "#5C7080",
    fontSize: 17,
    fontWeight: "bold",
    fontFamily: FONT_FAMILY,
    marginBottom: MARGIN_BOTTOM,
  },
  hr: {
    marginBottom: MARGIN_BOTTOM,
    borderBottomWidth: 1,
    borderBottomColor: "black",
  },
  strong: {
    fontFamily: FONT_FAMILY,
    fontWeight: "bold",
  },
  italic: {
    fontFamily: FONT_FAMILY,
    fontStyle: "italic",
  },
  strike: {
    textDecoration: "line-through",
  },
  code: {
    fontFamily: "Courier",
    marginBottom: MARGIN_BOTTOM,
    fontSize: FONT_SIZE,
    backgroundColor: "#f0f0f0",
    padding: "10px",
    margin: "10px 0",
    border: "1px solid #ddd",
  },
  blockquote: {
    fontSize: FONT_SIZE,
    fontStyle: "italic",
    backgroundColor: "#F5F8FA",
    borderLeft: "5px solid #30404D",
    padding: 20,
    marginBottom: MARGIN_BOTTOM,
  },
  img: {
    marginBottom: MARGIN_BOTTOM,
    maxHeight: 250,
    width: "100%",
    objectFit: "contain",
  },
});

// react-pdf reads any source that is not a URL as a path on the server, so
// only web URLs may reach it.
export const isWebUrl = (src: unknown): src is string =>
  typeof src === "string" && /^https?:\/\//i.test(src);

// Route handlers load React's server build, which has no createContext, so
// the request's image loader travels in async context instead.
const imageLoaderStorage = new AsyncLocalStorage<ImageLoader>();

const loadImage = (src: string): Promise<Buffer> => {
  const loader = imageLoaderStorage.getStore();
  if (!loader) return Promise.reject(new Error("No image loader"));
  return loader.load(src);
};

export const PdfImage = ({
  src,
}: {
  src?: string | Blob;
}): React.ReactElement | null =>
  // react-pdf skips an image whose loader throws, so a refused or broken
  // image leaves a gap instead of failing the export.
  isWebUrl(src) ? (
    <Image style={styles.img} src={() => loadImage(src)} />
  ) : null;

export const PdfLink = ({
  children,
  href,
}: {
  children?: React.ReactNode;
  href?: string;
}): React.ReactElement => (
  <Link style={styles.link} src={href ?? ""}>
    {children}
  </Link>
);

const isRenderedImage = (node: React.ReactNode): boolean =>
  React.isValidElement(node) &&
  node.type === PdfImage &&
  isWebUrl((node.props as { src?: unknown }).src);

/** A linked image, such as `[![alt](image)](url)`, is an image too. */
const containsImage = (node: React.ReactNode): boolean =>
  isRenderedImage(node) ||
  (React.isValidElement(node) &&
    node.type === PdfLink &&
    React.Children.toArray(
      (node.props as { children?: React.ReactNode }).children,
    ).some(isRenderedImage));

/**
 * Inline content must share one Text to flow on a line, but react-pdf cannot
 * put an Image inside Text, so images and linked images split the paragraph
 * into text runs.
 */
export const renderParagraphChildren = (
  children: React.ReactNode,
): React.ReactNode[] => {
  const blocks: React.ReactNode[] = [];
  let run: React.ReactNode[] = [];
  const flushRun = (): void => {
    if (run.length) blocks.push(<Text key={blocks.length}>{run}</Text>);
    run = [];
  };
  React.Children.forEach(children, (child) => {
    // A refused image renders nothing, so it must not split the text.
    if (
      React.isValidElement(child) &&
      child.type === PdfImage &&
      !isRenderedImage(child)
    )
      return;
    if (containsImage(child)) {
      flushRun();
      blocks.push(<View key={blocks.length}>{child}</View>);
    } else {
      run.push(child);
    }
  });
  flushRun();
  return blocks;
};

const NO_BREAK_SPACE = "\u00a0";

/** react-pdf drops leading spaces, so indentation becomes non-breaking spaces. */
export const keepIndentation = (code: string): string =>
  code.replace(/^[ \t]+/gm, (indent) =>
    indent.replace(/\t/g, "    ").replace(/ /g, NO_BREAK_SPACE),
  );

const components: Components = {
  del: ({ children }) => <Text style={styles.strike}>{children}</Text>,
  em: ({ children }) => <Text style={styles.italic}>{children}</Text>,
  strong: ({ children }) => <Text style={styles.strong}>{children}</Text>,
  a: PdfLink,
  hr: () => <View style={styles.hr} />,
  input: ({ checked }) => <Text>{checked ? "[x]" : "[ ]"}</Text>,
  ul: ({ children }) => <Text>{children}</Text>,
  li: ({ children }) => <Text style={styles.listItem}>{children}</Text>,
  ol: ({ children }) => <Text style={styles.listItem}>{children}</Text>,
  h1: ({ children }) => <Text style={styles.h1}>{children}</Text>,
  h2: ({ children }) => <Text style={styles.h2}>{children}</Text>,
  h3: ({ children }) => <Text style={styles.h3}>{children}</Text>,
  br: ({ children }) => <Text>{children}</Text>,
  code: ({ children }) => (
    <Text style={styles.code}>
      {typeof children === "string" ? keepIndentation(children) : children}
    </Text>
  ),
  blockquote: ({ children }) => (
    <View style={styles.blockquote}>{children}</View>
  ),
  img: PdfImage,
  p: ({ children }) => (
    <View style={styles.p}>{renderParagraphChildren(children)}</View>
  ),
};

export type PdfFile = {
  title: string;
  content: string;
};

const PdfDocument = ({ title, content }: PdfFile): React.ReactElement => (
  <Document>
    <Page style={styles.body}>
      <View>
        <Text style={styles.title}>{title}</Text>
      </View>
      <View>
        <Markdown
          components={components}
          remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
        >
          {content}
        </Markdown>
      </View>
    </Page>
  </Document>
);

/** The export cannot fit in one response; the route answers 413. */
export class PdfTooLargeError extends Error {}

/** Renders each file as a PDF named by its title and bundles them in a zip. */
export const createPdfZip = async (files: PdfFile[]): Promise<Buffer> => {
  const zip = new JSZip();
  const loader = createImageLoader();
  for (const { title, content } of files) {
    const pdf = await imageLoaderStorage.run(loader, () =>
      renderToBuffer(
        <PdfDocument title={title.replace(/\.pdf$/, "")} content={content} />,
      ),
    );
    // react-pdf leaves out an image it cannot load. Images left out for lack
    // of budget would make an incomplete export look complete, so fail.
    if (loader.isOverBudget())
      throw new PdfTooLargeError("Images exceed the size limit");
    zip.file(title, pdf);
  }
  return zip.generateAsync({ type: "nodebuffer" });
};
