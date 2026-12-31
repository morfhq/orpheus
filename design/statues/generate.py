"""Dithers the photos in sources/, cut out on black, into the statues of the landing page.

Every statue is a 1-bit PNG: light dots on a transparent background, one image
pixel per dot. The page scales them by whole numbers. index.ts lists them with
their sizes. Needs Pillow.
Run from anywhere: python3 design/statues/generate.py
"""
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / 'site' / 'src' / 'assets' / 'statues'
DOT = (0xed, 0xed, 0xed)
B = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]

# width: dots across. black, white: gray levels that become no dots and all dots.
# gamma: above 1 darkens the middle. shade: light left on the (left, right) sides.
# fade: rows at the bottom that fade out, for a photo that cuts the figure.
STATUES = {
    'heracles': dict(width=205, black=70, white=255, gamma=1.5, shade=(.7, 1)),
    'athena': dict(width=200, black=45, white=245, gamma=1.5, shade=(1.1, .4)),
    'zeus': dict(width=205, black=50, white=230, gamma=1.6, shade=(1.1, .4)),
    'hermes': dict(width=205, black=40, white=200, gamma=1.6, shade=(.35, 1.1), fade=40),
    'epicurus': dict(width=220, black=45, white=215, gamma=1.7, shade=(1.1, .3)),
    'orpheus': dict(width=370, black=45, white=215, gamma=1.6, shade=(1.1, .6)),
}


def dither(name, width, black, white, gamma, shade, fade=0):
    photo = Image.open(HERE / 'sources' / f'{name}.jpg').convert('L')
    small = photo.resize((width, round(photo.height * width / photo.width)), Image.LANCZOS)
    # Dots blur the folds and the curls: sharpen them first.
    small = small.filter(ImageFilter.UnsharpMask(radius=1.5, percent=90, threshold=0))
    small = small.point([round(255 * min(1, max(0, (v - black) / (white - black))) ** gamma) for v in range(256)])
    left, right = shade
    side = Image.new('L', (width, 1))
    side.putdata([round(127 * (left + (right - left) * x / width)) for x in range(width)])
    small = ImageChops.multiply(small, side.resize(small.size)).point(lambda v: min(255, v * 2))
    rows = Image.new('L', (1, small.height))
    rows.putdata([round(255 * min(1, (small.height - y) / (fade + 1))) for y in range(small.height)])
    small = ImageChops.multiply(small, rows.resize(small.size))
    limits = Image.new('L', small.size)
    limits.putdata([round((B[y % 4][x % 4] + .5) * 16) for y in range(small.height) for x in range(small.width)])
    dots = ImageChops.subtract(small, limits).point(lambda v: 1 if v else 0)
    image = Image.new('P', small.size)
    image.putpalette((0, 0, 0) + DOT)
    image.paste(dots)
    # The page lights the dots up in the order of B, so the crop keeps to its grid.
    x0, y0, x1, y1 = dots.getbbox()
    image = image.crop((x0 // 4 * 4, y0 // 4 * 4, x1, y1))
    image.save(OUT / f'{name}.png', bits=1, transparency=0, optimize=True)
    return image.size


sizes = {name: dither(name, **options) for name, options in STATUES.items()}
(OUT / 'index.ts').write_text(
    '// Written by design/statues/generate.py.\n'
    + ''.join(f'import {name} from "./{name}.png";\n' for name in sizes)
    + '\nexport const statues = {\n'
    + ''.join(f'  {name}: {{ src: {name}, width: {w}, height: {h} }},\n' for name, (w, h) in sizes.items())
    + '};\n'
)
