# Orpheus design (v2)

- Dark theme only. Colors live in `tokens.css`. The amber `--turn` is never decorative: it only means "your turn". The primary action is a white button.
- States: amber with border (your turn), pulsing white dot (working), green dot (done), ring (idle). Only one animated element, except in the Office, where the bots animate.
- Fonts: `@fontsource-variable/instrument-sans` (interface) and `@fontsource/jetbrains-mono` (only code: the terminal, the editor, diffs and code blocks). Paths, branches, models, counts and shortcuts use the interface font.
- Action icons: `lucide-react`. Pixel art only for the brand, avatars, mascot, empty states and the Office, at integer multiples.
- `sprites/logo*.svg` 15×16 lyre (resting and lit); `sprites/filo*.svg` 23×21 mascot; `sprites/avatars/` 16×16 gallery of Greek gods (`agent.svg` is for agents without a bot); `sprites/icon-*.svg` app and tray icons.
- The Office is an isometric Greek hall with no sprite files: `app/src/office/art/` draws its walls, furniture and the tunics under the bots' avatars at runtime. The floor plan is a square grid; only drawing goes through the projection in `app/src/office/iso.ts`.
- `hero/generate.py` draws the animated hero of the landing page (`site/`): dithered gods around a lyre, whose lit string is the only amber. Sources in [`hero/README.md`](hero/README.md).
- `home/generate.py` draws the Orpheus behind the home screen of the app, from the same photo as the landing page, as lyre strings instead of dots. It is a background: `.home-art` keeps it dim.
- `footer/generate.py` draws the large name at the end of the landing page, with the font of the interface.
- `features/generate.py` draws the small pictures of the features list of the landing page, in 40×40 dots.
- `statues/generate.py` dithers photos of Greek sculptures for the landing page only, with `dither.py` as the hero does: `#ededed` dots, never amber, one dot always a whole number of pixels. Sources in [`statues/README.md`](statues/README.md).
