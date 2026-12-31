# Orpheus landing page

React, Tailwind CSS and Vite. It is separate from the app: it has its own dependencies.

```sh
cd site
npm install
npm run dev       # development server
npm run build     # static files in site/dist/
```

- The build prerenders one page per language (`/` and `/pt/`). The `<head>` tags are in `src/seo.ts`; `public/` has `robots.txt`, `sitemap.xml`, the link preview images `share-en.png` and `share-pt.png` and the icons, copies of `design/sprites/icon-rest.svg` whose address never changes, as search engines ask. React takes over the prerendered page, so the first render has to match it: what depends on the visitor (`useLang`, `usePlatform`) comes right after.
- `vercel.json` has the cache of the assets and sends `/pt` to `/pt/`.
- The text, in English and Portuguese, is in `src/i18n.ts`.
- Colors follow [`design/README.md`](../design/README.md): amber only means "your turn".
- The hero art in `src/assets/hero/` is generated. Change [`design/hero/generate.py`](../design/hero/generate.py) and run `python3 design/hero/generate.py` from the repository root (needs Pillow) instead of editing the images. The link previews in `public/` are 1200×630 captures of it with the title over it. When you change them, change their names too: apps keep the old picture of a name.
- The statues in `src/assets/statues/` are generated too, by [`design/statues/generate.py`](../design/statues/generate.py) (needs Pillow). `src/components/Statue.tsx` lights their dots up with the scroll.
- What follows the scroll uses [GSAP](https://gsap.com) and its ScrollTrigger, through `useScroll` in `src/motion.ts`. The page has to be whole without it: that is what reduced motion and a browser without JavaScript get.
- What follows the mouse goes through `usePointer` in `src/pointer.ts`, which leaves out fingers and reduced motion. `src/scatter.ts` pushes the dots of the statues.
- Sprites come from `design/sprites/` and the drawings of the features from `design/features/`.
