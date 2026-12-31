"""Dithers the photos in sources/, cut out on black, into the statues of the landing page.

Every statue is a 1-bit PNG: light dots on a transparent background, one image
pixel per dot. The page scales them by whole numbers. index.ts lists them with
their sizes. Needs Pillow.
Run from anywhere: python3 design/statues/generate.py
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'site' / 'src' / 'assets' / 'statues'
sys.path.append(str(HERE.parent))
from dither import dots, save, tone

# The options are those of tone().
STATUES = {
    'heracles': dict(width=205, black=70, white=255, gamma=1.5, shade=(.7, 1)),
    'athena': dict(width=200, black=45, white=245, gamma=1.5, shade=(1.1, .4)),
    'zeus': dict(width=205, black=50, white=230, gamma=1.6, shade=(1.1, .4)),
    'hermes': dict(width=205, black=40, white=200, gamma=1.6, shade=(.35, 1.1), fade=40),
    'epicurus': dict(width=220, black=45, white=215, gamma=1.7, shade=(1.1, .3)),
    'orpheus': dict(width=370, black=45, white=215, gamma=1.6, shade=(1.1, .6)),
}


def statue(name, options):
    lit = dots(tone(HERE / 'sources' / f'{name}.jpg', **options))
    # The page lights the dots up in the order of B, so the crop keeps to its grid.
    x0, y0, x1, y1 = lit.getbbox()
    lit = lit.crop((x0 // 4 * 4, y0 // 4 * 4, x1, y1))
    save(lit, OUT / f'{name}.png')
    return lit.size


sizes = {name: statue(name, options) for name, options in STATUES.items()}
(OUT / 'index.ts').write_text(
    '// Written by design/statues/generate.py.\n'
    + ''.join(f'import {name} from "./{name}.png";\n' for name in sizes)
    + '\nexport const statues = {\n'
    + ''.join(f'  {name}: {{ src: {name}, width: {w}, height: {h} }},\n' for name, (w, h) in sizes.items())
    + '};\n'
)
