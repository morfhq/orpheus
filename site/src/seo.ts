import { GUIDE_INDEX, type GuidePage, guidePath } from "./guide/pages";
import { copies, type Lang, paths, tags } from "./i18n";
import { REPO } from "./links";

export const SITE = "https://www.theorpheus.dev";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

interface Page {
  title: string;
  description: string;
  /** The address of this page in each language. */
  paths: Record<Lang, string>;
  type?: string;
  /** What it is, for schema.org. */
  data: object[];
}

/** The tags of the <head> of a page. */
function tagsOf(lang: Lang, { title, description, paths, type = "website", data }: Page) {
  const url = SITE + paths[lang];
  const meta = (key: "name" | "property", name: string, content: string) => `<meta ${key}="${name}" content="${escape(content)}" />`;
  const alternate = (hreflang: string, path: string) => `<link rel="alternate" hreflang="${hreflang}" href="${SITE}${path}" />`;
  return [
    `<title>${escape(title)}</title>`,
    meta("name", "description", description),
    `<link rel="canonical" href="${url}" />`,
    alternate("en", paths.en),
    alternate("pt-BR", paths.pt),
    alternate("x-default", paths.en),
    meta("property", "og:type", type),
    meta("property", "og:site_name", "Orpheus"),
    meta("property", "og:url", url),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:locale", tags[lang] === "en" ? "en_US" : "pt_BR"),
    meta("property", "og:locale:alternate", tags[lang] === "en" ? "pt_BR" : "en_US"),
    meta("property", "og:image", image(lang)),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta("property", "og:image:alt", copies[lang].hero.alt),
    meta("name", "twitter:card", "summary_large_image"),
    // "<" escaped, so that no text can close the script early.
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": data }).replace(/</g, "\\u003c")}</script>`,
  ].join("\n    ");
}

// Apps keep the preview of an address: a new picture needs a new name.
const image = (lang: Lang) => `${SITE}/share-${lang}.png`;
const MORF = { "@type": "Organization", "@id": `${SITE}/#morf`, name: "Morf", url: "https://github.com/morfhq" };

export function head(lang: Lang) {
  const { title, description, faq, features } = copies[lang];
  return tagsOf(lang, {
    title,
    description,
    paths,
    data: [
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE}/#app`,
        name: "Orpheus",
        description,
        url: SITE + paths[lang],
        image: image(lang),
        inLanguage: tags[lang],
        operatingSystem: "Linux, macOS, Windows",
        applicationCategory: "DeveloperApplication",
        downloadUrl: `${REPO}/releases/latest`,
        license: `${REPO}/blob/main/LICENSE`,
        isAccessibleForFree: true,
        featureList: features.items.map(([name]) => name),
        offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
        author: { "@id": MORF["@id"] },
        sameAs: [REPO],
      },
      MORF,
      // The name over the address in the results; the domain is the one Google falls back to.
      { "@type": "WebSite", name: "Orpheus", alternateName: "theorpheus.dev", url: `${SITE}/`, inLanguage: Object.values(tags), publisher: { "@id": MORF["@id"] } },
      { "@type": "FAQPage", inLanguage: tags[lang], mainEntity: faq.items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  });
}

export function guideHead(lang: Lang, page: GuidePage) {
  const [title, description] = [page.title[lang], page.description[lang]];
  const trail = [["Orpheus", paths[lang]], [copies[lang].footer.guide, guidePath(lang)], ...(page === GUIDE_INDEX ? [] : [[page.name[lang], guidePath(lang, page)]])];
  return tagsOf(lang, {
    title: title.includes("Orpheus") ? title : `${title} | Orpheus`,
    description,
    paths: { en: guidePath("en", page), pt: guidePath("pt", page) },
    type: "article",
    data: [
      { "@type": "TechArticle", headline: title, description, url: SITE + guidePath(lang, page), image: image(lang), inLanguage: tags[lang], about: { "@type": "SoftwareApplication", "@id": `${SITE}/#app`, name: "Orpheus" }, author: { "@id": MORF["@id"] }, publisher: { "@id": MORF["@id"] } },
      MORF,
      { "@type": "BreadcrumbList", itemListElement: trail.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })) },
    ],
  });
}
