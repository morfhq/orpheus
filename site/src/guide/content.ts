import { Marked, type Token, type Tokens } from "marked";
import en from "../../../docs/guide.md?raw";
import pt from "../../../docs/guide.pt-BR.md?raw";
import { type Lang, paths } from "../i18n";
import { REPO } from "../links";
import { GUIDE_INDEX, GUIDE_PAGES, type GuidePage } from "./pages";

/** A heading of the guide, with what is under it until the next "##" or "###". */
interface Block {
  title: string;
  parent?: Block;
  body: Token[];
}

/** What the site leaves to its own footer. */
const OMITTED = ["Contributing", "License"];
/** Copied from docs/images/ by prerender.mjs. */
const IMAGES = { "images/review.png": { src: "/guide/review.png", width: 2560, height: 1520 } };

const slugify = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");

function resolve(href: string, lang: Lang) {
  // The download section has the same files and steps as the README.
  if (/^\.\.\/README(\.pt-BR)?\.md#(installation|instalação)$/.test(href)) return `${paths[lang]}#install`;
  return new URL(href, `${REPO}/blob/main/docs/`).href;
}

function markdown(lang: Lang) {
  return new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${slugify(text)}">${this.parser.parseInline(tokens)}</h${depth}>`;
      },
      link({ href, tokens }) {
        const url = resolve(href, lang);
        return `<a href="${url}"${url.startsWith("http") ? ' target="_blank" rel="noreferrer"' : ""}>${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, text }) {
        const image = IMAGES[href as keyof typeof IMAGES];
        if (!image) throw new Error(`The guide has an image the site does not know: ${href}`);
        return `<img src="${image.src}" width="${image.width}" height="${image.height}" alt="${text.replace(/"/g, "&quot;")}" loading="lazy" />`;
      },
    },
  });
}

function blocks(source: string) {
  const list: Block[] = [];
  let parent: Block | undefined;
  for (const token of new Marked().lexer(source)) {
    if (token.type === "heading" && (token.depth === 2 || token.depth === 3)) {
      const block: Block = { title: token.text, parent: token.depth === 3 ? parent : undefined, body: [] };
      if (token.depth === 2) parent = block;
      list.push(block);
    } else if (token.type !== "space") list.at(-1)?.body.push(token);
  }
  return list;
}

const sources: Record<Lang, Block[]> = { en: blocks(en), pt: blocks(pt) };
if (sources.en.length !== sources.pt.length || sources.en.some(({ parent }, i) => !parent !== !sources.pt[i].parent)) throw new Error("docs/guide.md and docs/guide.pt-BR.md do not have the same headings");

// The places of the blocks of each page: the same in both languages, whose headings go in the same order.
const all = [GUIDE_INDEX, ...GUIDE_PAGES];
const named = new Set(all.flatMap(({ sections }) => sections));
const places = new Map(
  all.map((page) => [
    page,
    page.sections.flatMap((title) => {
      const at = sources.en.findIndex((block) => block.title === title);
      if (at < 0) throw new Error(`docs/guide.md has no heading "${title}"`);
      return [at, ...sources.en.flatMap((block, i) => (block.parent === sources.en[at] && !named.has(block.title) ? [i] : []))];
    }),
  ]),
);
const used = new Set([...places.values()].flat());
sources.en.forEach(({ title, body }, i) => {
  if (body.length && !used.has(i) && !OMITTED.includes(title)) throw new Error(`No page of the site has "${title}", of docs/guide.md: add it to site/src/guide/pages.ts`);
});

export interface Content {
  html: string;
  headings: { id: string; title: string }[];
}

export function content(page: GuidePage, lang: Lang): Content {
  const shown = places
    .get(page)!
    .map((i) => sources[lang][i])
    .filter(({ body }) => body.length);
  const marked = markdown(lang);
  const headings: Content["headings"] = [];
  const html = shown.map((block, i) => {
    // The title of the page says it already.
    const untitled = i === 0 && (shown.length === 1 || shown[1].parent === block);
    const id = slugify(block.title);
    if (!untitled) headings.push({ id, title: block.title.replace(/`/g, "") });
    const title = untitled ? [] : [{ ...(new Marked().lexer(`## ${block.title}`)[0] as Tokens.Heading) }];
    // One level up, under the title of the page or of the block.
    const body = block.body.map((token) => (token.type === "heading" ? { ...token, depth: untitled ? 2 : 3 } : token));
    for (const token of body) if (untitled && token.type === "heading") headings.push({ id: slugify((token as Tokens.Heading).text), title: (token as Tokens.Heading).text.replace(/`/g, "") });
    return marked.parser([...title, ...body]);
  });
  return { html: html.join("\n"), headings };
}
