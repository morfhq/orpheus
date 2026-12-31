// Writes one static page per language over the built index.html: search engines
// and link previews get the text without running the script.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { pages } from "./dist-ssr/prerender.js";

const template = await readFile("dist/index.html", "utf8");
// The font of the text, asked for before the stylesheet that names it arrives.
const font = (await readdir("dist/assets")).find((file) => /^instrument-sans-latin-wght.*\.woff2$/.test(file));
if (!font) throw new Error("The font to preload is not in dist/assets");
const preload = `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin />\n    `;
for (const { path, tag, head, body } of pages) {
  const html = template
    .replace('lang="en"', `lang="${tag}"`)
    .replace("<!--head-->", () => preload + head)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
  await mkdir(`dist${path}`, { recursive: true });
  await writeFile(`dist${path}index.html`, html);
}
await rm("dist-ssr", { recursive: true });
