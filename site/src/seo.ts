import { copies, type Lang, paths, tags } from "./i18n";
import { REPO } from "./links";

export const SITE = "https://www.theorpheus.dev";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The tags of the <head> of one language's page. */
export function head(lang: Lang) {
  const { title, description, faq, features, hero } = copies[lang];
  const url = SITE + paths[lang];
  // Apps keep the preview of an address: a new picture needs a new name.
  const image = `${SITE}/share-${lang}.png`;
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE}/#app`,
        name: "Orpheus",
        description,
        url,
        image,
        inLanguage: tags[lang],
        operatingSystem: "Linux, macOS, Windows",
        applicationCategory: "DeveloperApplication",
        downloadUrl: `${REPO}/releases/latest`,
        license: `${REPO}/blob/main/LICENSE`,
        isAccessibleForFree: true,
        featureList: features.items.map(([name]) => name),
        offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
        author: { "@id": `${SITE}/#morf` },
        sameAs: [REPO],
      },
      { "@type": "Organization", "@id": `${SITE}/#morf`, name: "Morf", url: "https://github.com/morfhq" },
      // The name over the address in the results; the domain is the one Google falls back to.
      { "@type": "WebSite", name: "Orpheus", alternateName: "theorpheus.dev", url: `${SITE}/`, inLanguage: Object.values(tags), publisher: { "@id": `${SITE}/#morf` } },
      { "@type": "FAQPage", inLanguage: tags[lang], mainEntity: faq.items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  };
  const meta = (key: "name" | "property", name: string, content: string) => `<meta ${key}="${name}" content="${escape(content)}" />`;
  const alternate = (hreflang: string, path: string) => `<link rel="alternate" hreflang="${hreflang}" href="${SITE}${path}" />`;
  return [
    `<title>${escape(title)}</title>`,
    meta("name", "description", description),
    `<link rel="canonical" href="${url}" />`,
    alternate("en", paths.en),
    alternate("pt-BR", paths.pt),
    alternate("x-default", paths.en),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "Orpheus"),
    meta("property", "og:url", url),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("property", "og:locale", tags[lang] === "en" ? "en_US" : "pt_BR"),
    meta("property", "og:locale:alternate", tags[lang] === "en" ? "pt_BR" : "en_US"),
    meta("property", "og:image", image),
    meta("property", "og:image:width", "1200"),
    meta("property", "og:image:height", "630"),
    meta("property", "og:image:alt", hero.alt),
    meta("name", "twitter:card", "summary_large_image"),
    // "<" escaped, so that no text can close the script early.
    `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`,
  ].join("\n    ");
}
