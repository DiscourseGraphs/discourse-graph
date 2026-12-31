import type { Extension, HtmlExtension, State } from "micromark-util-types";

declare module "micromark-util-types" {
  // Micromark's token registry is extended through interface merging.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface TokenTypeMap {
    obsidianImageEmbed: "obsidianImageEmbed";
  }
}

export const obsidianImageEmbeds: Extension = {
  text: {
    33: {
      tokenize: (effects, ok, nok) => {
        const open: State = (code) => {
          if (code !== 91) return nok(code);
          effects.consume(code);
          return body;
        };
        const body: State = (code) => {
          if (code === null || code < -2 || code === 91) return nok(code);
          effects.consume(code);
          return code === 93 ? close : body;
        };
        const close: State = (code) => {
          if (code !== 93) return nok(code);
          effects.consume(code);
          effects.exit("obsidianImageEmbed");
          return ok;
        };
        return (code) => {
          effects.enter("obsidianImageEmbed");
          effects.consume(code);
          return (code) => {
            if (code !== 91) return nok(code);
            effects.consume(code);
            return open;
          };
        };
      },
    },
  },
};

export const obsidianImageEmbedsHtml: HtmlExtension = {
  exit: {
    obsidianImageEmbed(token) {
      const literal = this.sliceSerialize(token);
      // Obsidian escapes the separator when an embed appears in a table cell.
      const [locator, label] = literal.slice(3, -2).split(/\\?\|/, 2);
      if (!locator || !/\.(?:avif|gif|jpe?g|png|webp)$/i.test(locator)) {
        this.raw(this.encode(literal));
        return;
      }
      const alt = label && !/^\d+(?:x\d+)?$/.test(label) ? label : locator;
      this.tag(
        `<img src="${this.encode(locator)}" alt="${this.encode(alt)}" data-obsidian-embed="" />`,
      );
    },
  },
};
