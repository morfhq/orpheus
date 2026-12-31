"""Draws the large name at the end of the landing page into site/src/assets/footer/.

The logo and the name, which sink into the dark. One image pixel is one dot.
There is a small one for phones and tablets. Needs Pillow, and the packages of site/ for
the font.
Run from anywhere: python3 design/footer/generate.py
"""
import re, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = ROOT / 'site' / 'src' / 'assets' / 'footer'
FONT = ROOT / 'site' / 'node_modules' / '@fontsource-variable' / 'instrument-sans' / 'files' / 'instrument-sans-latin-wght-normal.woff2'
sys.path.append(str(HERE.parent))
from dither import dots, save

LOGO = re.findall(r'<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="#(\w\w)', (ROOT / 'design/sprites/logo.svg').read_text())
FINE = 4  # Samples per dot, each way, for the letters.


def name(width, unit):
    """width: dots across. unit: dots of each pixel of the logo."""
    mark = Image.new('L', (15 * unit, 16 * unit))
    for x, y, w, h, gray in LOGO:
        x, y, w, h = (int(v) * unit for v in (x, y, w, h))
        ImageDraw.Draw(mark).rectangle((x, y, x + w - 1, y + h - 1), fill=int(gray, 16))
    left = mark.width + 2 * unit
    # As large as fits.
    size = 10
    while True:
        font = ImageFont.truetype(str(FONT), size + 1)
        font.set_variation_by_axes([700])
        gap = -.012 * size
        if sum(font.getlength(c) + gap for c in 'orpheus') > (width - left - 1) * FINE: break
        size += 1
    text = Image.new('L', ((width - left) * FINE + size, 14 * unit * FINE))
    # The letters stand where the logo does.
    x, base = 0, 13.6 * unit * FINE
    for c in 'orpheus':
        layer = Image.new('L', text.size)
        ImageDraw.Draw(layer).text((x, base), c, font=font, fill=255, anchor='ls')
        text = ImageChops.lighter(text, layer)
        x += font.getlength(c) + gap
    text = text.resize((text.width // FINE, text.height // FINE), Image.LANCZOS)
    picture = Image.new('L', (width, 14 * unit))
    picture.paste(mark, (0, 0))
    picture.paste(text, (left, 0))
    # From light to nothing.
    fade = Image.new('L', (1, picture.height))
    fade.putdata([round(235 * (1 - y / picture.height) ** .9) for y in range(picture.height)])
    return dots(ImageChops.multiply(picture, fade.resize(picture.size)))


OUT.mkdir(parents=True, exist_ok=True)
for file, width, unit in (('name', 536, 8), ('name-small', 312, 5)):
    picture = name(width, unit)
    save(picture, OUT / f'{file}.png')
    print(file, picture.size)
