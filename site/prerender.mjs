// Writes the static pages over the built index.html: the landing page and the user guide, in each
// language. Search engines and link previews get the text without running the script.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { pages, sitemap } from "./dist-ssr/prerender.js";

const template = await readFile("dist/index.html", "utf8");
// The font of the text, asked for before the stylesheet that names it arrives.
const font = (await readdir("dist/assets")).find((file) => /^instrument-sans-latin-wght.*\.woff2$/.test(file));
if (!font) throw new Error("The font to preload is not in dist/assets");
const preload = `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin />\n    `;
const script = /\n *<script type="module"[^>]*><\/script>/;
if (!script.test(template)) throw new Error("The script of the page is not in dist/index.html");
for (const { path, tag, head, body, live } of pages) {
  const html = (live ? template : template.replace(script, ""))
    .replace('lang="en"', `lang="${tag}"`)
    .replace("<!--head-->", () => preload + head)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
  await mkdir(`dist${path}`, { recursive: true });
  await writeFile(`dist${path}index.html`, html);
}
await writeFile("dist/sitemap.xml", sitemap);
await copyFile("../docs/images/review.png", "dist/guide/review.png");
await rm("dist-ssr", { recursive: true });
