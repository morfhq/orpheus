import { renderToString } from "react-dom/server";
import { App } from "./App";
import { Guide } from "./guide/Guide";
import { GUIDE_INDEX, GUIDE_PAGES, guidePath } from "./guide/pages";
import { type Lang, paths, tags } from "./i18n";
import { guideHead, head, SITE } from "./seo";

interface Page {
  path: string;
  tag: string;
  head: string;
  body: string;
  /** Whether React runs on it. */
  live: boolean;
}

const langs = Object.keys(paths) as Lang[];

export const pages: Page[] = [
  ...langs.map((lang) => ({ path: paths[lang], tag: tags[lang], head: head(lang), body: renderToString(<App initial={lang} />), live: true })),
  ...[GUIDE_INDEX, ...GUIDE_PAGES].flatMap((page) =>
    langs.map((lang) => ({ path: guidePath(lang, page), tag: tags[lang], head: guideHead(lang, page), body: renderToString(<Guide lang={lang} page={page} />), live: false })),
  ),
];

/** Every page, each with its address in the other language. */
export const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${[paths, ...[GUIDE_INDEX, ...GUIDE_PAGES].map((page) => ({ en: guidePath("en", page), pt: guidePath("pt", page) }))]
  .flatMap((page) =>
    langs.map(
      (lang) => `  <url>
    <loc>${SITE}${page[lang]}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${SITE}${page.en}" />
    <xhtml:link rel="alternate" hreflang="pt-BR" href="${SITE}${page.pt}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${page.en}" />
  </url>`,
    ),
  )
  .join("\n")}
</urlset>
`;
